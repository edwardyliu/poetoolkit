/**
 * Economy and item-pricing services: poe.ninja snapshots, the Trade2 static registries, and
 * enrichment of a parsed item with prices, matched stat IDs, and trade links. Every network
 * result is cached in SQLite so restarts are instant and offline-capable.
 *
 * @module
 */
import {
  buildLinksForItem,
  estimateItemSellPrice,
  type EconomyPriceEntry,
  type EconomySnapshot,
  type ParsedItem,
  type TradeStatEntry,
} from '@poetoolkit/core';
import { ECONOMY_CACHE_TTL_MS, TRADE_STATIC_TTL_MS } from '../constants.js';
import type { MainContext } from '../context.js';
import type { ParsedItemResponse } from '../ipc-contract.js';

/** How long a price check waits for the Trade2 registries before it opens without them. */
const REGISTRY_WAIT_MS = 1_000;

/** Registry loads still running, so repeated price checks share one. */
const registryLoads = new WeakMap<MainContext, Promise<void>>();

/** Which SQLite caches were fresh enough to hydrate the services at startup. */
export interface SqliteHydrationResult {
  /** The poe.ninja snapshot for the league was cached. */
  economyFresh: boolean;
  /** The Trade2 item registry (`/data/items`) was cached. */
  itemsFresh: boolean;
  /** The Trade2 stat dictionary (`/data/stats`) was cached. */
  statsFresh: boolean;
}

/**
 * Hydrates poe.ninja, GGG `/data/items`, GGG `/data/stats`, and the league list from SQLite
 * (in under 15 ms) so the app is ready offline and avoids duplicate API requests on restart.
 *
 * @param ctx - Host context.
 * @param league - League whose economy snapshot to load.
 * @returns Which caches were fresh; stale ones are refreshed by the startup tasks.
 */
export function hydrateServicesFromSqlite(ctx: MainContext, league: string): SqliteHydrationResult {
  const { localDb } = ctx;
  const { economy, trade } = ctx.services;
  let economyFresh = false;
  let itemsFresh = false;
  let statsFresh = false;

  const cachedEconomy = localDb.getCachedApi<{
    snapshot: EconomySnapshot;
    entries: EconomyPriceEntry[];
  }>(`economy:${league.toLowerCase()}`);
  if (cachedEconomy && economy.hydrateCache(cachedEconomy)) {
    economyFresh = true;
  }

  const cachedItems = localDb.getCachedApi<Array<{ type: string; groupId: string }>>('trade2:items');
  if (cachedItems && trade.hydrateItemRegistryCache(cachedItems) > 0) {
    itemsFresh = true;
  }

  const cachedStats = localDb.getCachedApi<TradeStatEntry[]>('trade2:stats');
  if (cachedStats && trade.hydrateStatDictionaryCache(cachedStats) > 0) {
    statsFresh = true;
  }

  const cachedLeagues = localDb.getCachedApi<string[]>('trade2:leagues');
  if (cachedLeagues && cachedLeagues.length > 0) {
    ctx.state.availableLeagues = cachedLeagues;
  }

  return { economyFresh, itemsFresh, statsFresh };
}

/**
 * Fetches a fresh poe.ninja snapshot and caches it when it is complete. A failed or partial
 * refresh is not cached, so the next start tries again instead of reusing old prices. Neither is
 * one that was dropped because another league was requested meanwhile.
 *
 * @param ctx - Host context.
 * @param league - League to price.
 * @returns The new snapshot (possibly a fallback when poe.ninja is unreachable), or the current one
 *   when the refresh was dropped.
 */
export async function refreshAndCacheEconomy(
  ctx: MainContext,
  league: string,
): Promise<EconomySnapshot> {
  const economy = ctx.services.economy;
  const before = economy.getSnapshot();
  const snapshot = await economy.refresh(league);
  // A dropped refresh returns the prices already loaded, or those of the other league
  const isNew =
    snapshot !== before && snapshot.league.toLowerCase() === (league.trim() || 'Standard').toLowerCase();
  if (isNew && snapshot.source === 'poe.ninja' && !snapshot.error) {
    ctx.localDb.setCachedApi(
      `economy:${league.toLowerCase()}`,
      'economy',
      economy.exportCache(),
      ECONOMY_CACHE_TTL_MS,
    );
  }
  return snapshot;
}

/**
 * Loads the Trade2 item registry and stat dictionary when they are empty (or always when
 * `force`), caching each in SQLite. Calls without `force` share a load that is already running.
 *
 * @param ctx - Host context.
 * @param force - Reload even when already loaded.
 */
export async function ensureStaticRegistriesLoaded(ctx: MainContext, force = false): Promise<void> {
  if (force) return loadStaticRegistries(ctx, true);
  let load = registryLoads.get(ctx);
  if (!load) {
    load = loadStaticRegistries(ctx, false).finally(() => registryLoads.delete(ctx));
    registryLoads.set(ctx, load);
  }
  return load;
}

async function loadStaticRegistries(ctx: MainContext, force: boolean): Promise<void> {
  const { localDb } = ctx;
  const trade = ctx.services.trade;
  if (force || trade.getKnownBaseTypes().length === 0) {
    const count = await trade.loadItemRegistry();
    if (count > 0) {
      localDb.setCachedApi(
        'trade2:items',
        'trade-static',
        trade.exportItemRegistryCache(),
        TRADE_STATIC_TTL_MS,
      );
    }
  }
  if (force || trade.exportStatDictionaryCache().length === 0) {
    const count = await trade.loadStatDictionary();
    if (count > 0) {
      localDb.setCachedApi(
        'trade2:stats',
        'trade-static',
        trade.exportStatDictionaryCache(),
        TRADE_STATIC_TTL_MS,
      );
    }
  }
}

/** Waits for the registries, but only briefly: a slow load finishes in the background. */
async function waitForStaticRegistries(ctx: MainContext): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const load = ensureStaticRegistriesLoaded(ctx).catch((err: unknown) => {
    ctx.log('warn', 'MARKET', 'registries:load-failed', { error: err });
  });
  await Promise.race([load, new Promise((resolve) => (timer = setTimeout(resolve, REGISTRY_WAIT_MS)))]);
  clearTimeout(timer);
}

/**
 * Turns a parsed item into the price-check payload: canonical base type, poe.ninja instant
 * price, sell estimate, Trade2 stat IDs for each mod, and external links. When the Trade2
 * registries are still loading after a second, it goes on without them, so the canonical base type
 * and stat IDs may be missing.
 *
 * @param ctx - Host context.
 * @param item - Parsed item, or `null` when nothing was captured.
 * @returns The enriched item, or `{ item: null, matchedStatIds: {} }` for `null`.
 */
export async function enrichParsedItem(
  ctx: MainContext,
  item: ParsedItem | null,
): Promise<ParsedItemResponse> {
  if (!item) {
    return { item: null, matchedStatIds: {} };
  }
  const { economy, trade } = ctx.services;
  if (!process.env.POETOOLKIT_SMOKE_TEST && !process.env.POETOOLKIT_CAPTURE_DIR) {
    await waitForStaticRegistries(ctx);
  }
  const resolved = trade.resolveCanonicalBaseType(item);
  const normalizedItem: ParsedItem =
    resolved.baseType && resolved.baseType !== item.baseType
      ? { ...item, baseType: resolved.baseType }
      : item;

  const league = ctx.settings.get().league;
  const instantPrice = economy.lookupItem(normalizedItem);
  const matchedStatIds: Record<string, string> = {};
  for (const mod of normalizedItem.mods) {
    const match = trade.matchTradeStat(mod);
    if (match) {
      matchedStatIds[mod.id] = match.id;
    }
  }
  const queryPayload = trade.buildQueryPayload({
    league,
    item: normalizedItem,
    includeBaseType: true,
    includeRarity: true,
  });
  const estimate = estimateItemSellPrice({
    item: normalizedItem,
    listings: [],
    instantPrice,
    economy,
    activeModFilterCount: 0,
  });
  return {
    item: normalizedItem,
    instantPrice,
    estimate,
    links: buildLinksForItem(normalizedItem, league, queryPayload),
    matchedStatIds,
  };
}
