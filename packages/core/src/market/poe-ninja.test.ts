import { describe, expect, it, vi } from 'vitest';
import { PoeNinjaEconomyService, type FetchLike } from './poe-ninja.js';
import { normalizeCurrencyToExalted } from './estimator.js';
import { parsePoE2Item } from '../item-parser/parser.js';
import { POE2_SAMPLE_ITEMS } from '../item-parser/samples.js';

function makeRes(ok: boolean, status: number, body: unknown) {
  return {
    ok,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

describe('PoeNinjaEconomyService', () => {
  it('seeds fallback entries immediately and searches/matches currencies and uniques', () => {
    const svc = new PoeNinjaEconomyService(async () => makeRes(false, 503, {}));
    const snap = svc.getSnapshot();
    expect(snap.source).toBe('fallback');
    expect(snap.entriesCount).toBeGreaterThan(5);

    const divine = svc.lookupByName('Divine Orb');
    expect(divine?.primaryCurrency).toBe('divine');
    expect(svc.lookupByName('')).toBeUndefined();

    const bow = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    expect(svc.lookupItem(bow)).toBeUndefined(); // Rare items skip instant cache

    const unique = parsePoE2Item(POE2_SAMPLE_ITEMS[1].clipboardText)!;
    expect(svc.lookupItem(unique)?.name).toBe('Ingenuity');

    expect(svc.searchEntries('').length).toBeGreaterThan(0);
    expect(svc.searchEntries('divine')[0].name).toBe('Divine Orb');
  });

  it('ingests live poe.ninja exchange and stash item overviews', async () => {
    const fetcher: FetchLike = async (url) => {
      if (url.includes('/exchange/current/overview') && url.includes('type=Currency')) {
        return makeRes(true, 200, {
          core: { primary: 'exalted', rates: { divine: 0.008 } },
          items: [
            { id: 'divine', name: 'Divine Orb', image: 'https://cdn/div.png' },
            { id: 'chaos', name: 'Chaos Orb', image: 'https://cdn/chaos.png' },
          ],
          lines: [
            { id: 'divine', primaryValue: 125, volumePrimaryValue: 9000, sparkline: { data: [120, 125], totalChange: 4.1 } },
            { id: 'chaos', primaryValue: 2.5, volumePrimaryValue: 4000 },
          ],
        });
      }
      if (url.includes('/stash/current/item/overview') && url.includes('type=UniqueAccessories')) {
        return makeRes(true, 200, {
          lines: [
            {
              id: 42,
              name: 'Astramentis',
              divineValue: 155,
              exaltedValue: 19375,
              sparkline: { data: [150, 155], totalChange: 3.3 },
              listingCount: 18,
            },
            {
              id: 43,
              name: 'Cheap Unique Ring',
              exaltedValue: 12,
            },
            {
              id: 44,
              name: 'Chaos Unique Ring',
              chaosValue: 6,
            },
          ],
        });
      }
      return makeRes(false, 404, {});
    };

    const svc = new PoeNinjaEconomyService(fetcher);
    const snap = await svc.refresh('Dawn of the Hunt');

    expect(snap.source).toBe('poe.ninja');
    expect(snap.league).toBe('Dawn of the Hunt');
    expect(snap.divineToExalted).toBe(125);
    expect(svc.lookupByName('Divine Orb')?.exaltedValue).toBe(125);
    expect(svc.lookupByName('Astramentis')?.primaryCurrency).toBe('divine');
    expect(svc.lookupByName('Cheap Unique Ring')?.primaryCurrency).toBe('exalted');
    expect(svc.lookupByName('Chaos Unique Ring')?.primaryCurrency).toBe('chaos');
  });

  it('handles divine-primary and chaos-primary exchange responses cleanly', async () => {
    const fetcher: FetchLike = async (url) => {
      if (url.includes('type=Currency')) {
        return makeRes(true, 200, {
          core: { primary: 'divine', rates: {} },
          items: [{ id: 'mirror', name: 'Mirror of Kalandra' }],
          lines: [{ id: 'mirror', primaryValue: 900 }],
        });
      }
      if (url.includes('type=Runes')) {
        return makeRes(true, 200, {
          core: { primary: 'chaos', rates: {} },
          items: [{ id: 'iron-rune', name: 'Iron Rune' }],
          lines: [{ id: 'iron-rune', primaryValue: 3 }],
        });
      }
      return makeRes(false, 404, {});
    };

    const svc = new PoeNinjaEconomyService(fetcher);
    const snap = await svc.refresh('');
    expect(snap.league).toBe('Standard');
    expect(svc.lookupByName('Mirror of Kalandra')?.divineValue).toBe(900);
    expect(svc.lookupByName('Iron Rune')?.chaosValue).toBe(3);
    expect(svc.searchEntries('runes').length).toBeGreaterThan(0);
  });

  it('uses the exchange rates of divine-primary and chaos-primary responses', async () => {
    const load = async (primary: string, rates: Record<string, number>, lines: Record<string, number>) => {
      const svc = new PoeNinjaEconomyService(async (url) => {
        // Later categories carry no rates and must not clear the first ones
        if (url.includes('type=Runes')) return makeRes(true, 200, { core: { primary }, lines: [{ id: 'Rune', primaryValue: 1 }] });
        if (!url.includes('type=Currency')) return makeRes(false, 404, {});
        return makeRes(true, 200, {
          core: { primary, rates },
          lines: Object.entries(lines).map(([id, primaryValue]) => ({ id, primaryValue })),
        });
      });
      await svc.refresh('Standard');
      return svc;
    };

    const divine = await load('divine', { exalted: 400, chaos: 40 }, { 'Exalted Orb': 0.0025, 'Chaos Orb': 0.025 });
    expect(divine.getSnapshot()).toMatchObject({ divineToExalted: 400, divineToChaos: 40 });
    expect(normalizeCurrencyToExalted(2, 'divine', divine)).toBe(800);
    expect(normalizeCurrencyToExalted(10, 'chaos', divine)).toBeCloseTo(100);
    expect(divine.lookupByName('Exalted Orb')).toMatchObject({ primaryValue: 0.0025, divineValue: 0.0025 });

    const chaos = await load('chaos', { exalted: 10, divine: 0.025 }, { 'Divine Orb': 40, 'Chaos Orb': 1 });
    expect(chaos.getSnapshot()).toMatchObject({ divineToExalted: 400, divineToChaos: 40 });
    expect(chaos.lookupByName('Divine Orb')?.divineValue).toBe(1);
    expect(normalizeCurrencyToExalted(10, 'chaos', chaos)).toBeCloseTo(100);
  });

  it('never keeps one league\'s prices under another league when a refresh fails', async () => {
    let online = true;
    const svc = new PoeNinjaEconomyService(async (url) =>
      online && url.includes('type=Currency')
        ? makeRes(true, 200, {
            core: { primary: 'exalted', rates: { divine: 0.0025 } },
            lines: [{ id: 'Divine Orb', primaryValue: 400 }],
          })
        : makeRes(false, online ? 404 : 503, {}),
    );
    expect((await svc.refresh('Old')).error).toBeUndefined();

    online = false;
    // Same league: live prices stay, with the error
    expect(await svc.refresh('Old')).toMatchObject({ league: 'Old', source: 'poe.ninja', divineToExalted: 400 });
    expect(svc.getSnapshot().error).toContain('HTTP 503');

    expect(await svc.refresh('New')).toMatchObject({ league: 'New', source: 'fallback', divineToExalted: 120 });
    expect(svc.getSnapshot().error).toContain('HTTP 503');
    expect(svc.lookupByName('Divine Orb')?.source).toBe('fallback');
  });

  it('keeps the previous prices of a category that failed and reports it', async () => {
    let failing = '';
    const svc = new PoeNinjaEconomyService(async (url) => {
      const type = new URL(url).searchParams.get('type')!;
      if (type === failing) return makeRes(false, 429, {});
      if (type === 'Currency') {
        return makeRes(true, 200, {
          core: { primary: 'exalted', rates: { divine: 0.0025, chaos: 0.1 } },
          lines: [{ id: 'Divine Orb', primaryValue: 400 }, { id: 'Chaos Orb', primaryValue: 10 }],
        });
      }
      if (type === 'Runes') return makeRes(true, 200, { lines: [{ id: 'Iron Rune', primaryValue: 3 }] });
      if (type === 'UniqueJewels') return makeRes(true, 200, { lines: [{ name: 'Jewel', exaltedValue: 7 }] });
      return makeRes(false, 404, {});
    });
    await svc.refresh('Standard');

    failing = 'Currency';
    const partial = await svc.refresh('Standard');
    expect(partial).toMatchObject({ source: 'poe.ninja', divineToExalted: 400, divineToChaos: 40 });
    expect(partial.error).toContain('Currency HTTP 429');
    expect(normalizeCurrencyToExalted(10, 'chaos', svc)).toBe(100);

    failing = 'UniqueJewels';
    expect((await svc.refresh('Standard')).error).toContain('UniqueJewels HTTP 429');
    expect(svc.lookupByName('Jewel')?.exaltedValue).toBe(7);

    // Another league must not inherit them
    expect((await svc.refresh('Hardcore')).error).toContain('UniqueJewels HTTP 429');
    expect(svc.lookupByName('Jewel')).toBeUndefined();
  });

  it('stops after a request that times out and keeps the prices of the remaining categories', async () => {
    let stalled = false;
    const requested: string[] = [];
    const svc = new PoeNinjaEconomyService((url, init) => {
      const type = new URL(url).searchParams.get('type')!;
      requested.push(type);
      if (stalled && type === 'Runes') {
        return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      }
      if (type === 'Currency') return Promise.resolve(makeRes(true, 200, { lines: [{ id: 'Divine Orb', primaryValue: stalled ? 500 : 400 }] }));
      if (type === 'UniqueJewels') return Promise.resolve(makeRes(true, 200, { lines: [{ name: 'Jewel', exaltedValue: 7 }] }));
      return Promise.resolve(makeRes(false, 404, {}));
    });
    await svc.refresh('Standard');

    stalled = true;
    requested.length = 0;
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 5);
      return controller.signal;
    });
    const partial = await svc.refresh('Standard');
    timeout.mockRestore();
    expect(requested).toEqual(['Currency', 'Runes']);
    expect(partial.error).toBe('poe.ninja Runes timed out');
    expect(svc.lookupByName('Divine Orb')?.exaltedValue).toBe(500);
    expect(svc.lookupByName('Jewel')?.exaltedValue).toBe(7);
  });

  it('retains fallback snapshot and reports error gracefully when offline', async () => {
    const svc = new PoeNinjaEconomyService(async () => {
      throw new Error('ECONNREFUSED');
    });
    const snap = await svc.refresh('Standard');
    expect(snap.source).toBe('fallback');
    expect(snap.error).toContain('ECONNREFUSED');
  });

  it('exports and hydrates economy snapshots from local SQLite cache', () => {
    const svcA = new PoeNinjaEconomyService(async () => makeRes(false, 503, {}));
    const exported = svcA.exportCache();
    expect(exported.entries.length).toBeGreaterThan(5);

    const svcB = new PoeNinjaEconomyService(async () => {
      throw new Error('Should not fetch');
    });
    expect(svcB.hydrateCache(null as unknown as ReturnType<PoeNinjaEconomyService['exportCache']>)).toBe(false);
    expect(
      svcB.hydrateCache({
        snapshot: {
          league: 'Conquerors of Wraeclast',
          updatedAtMs: 1_700_000_000_000,
          entriesCount: 1,
          divineToExalted: 140,
          source: 'poe.ninja',
        },
        entries: [
          {
            id: 'divine',
            name: 'Divine Orb',
            category: 'Currency',
            primaryValue: 140,
            primaryCurrency: 'exalted',
            exaltedValue: 140,
            divineValue: 1,
          },
        ],
      }),
    ).toBe(true);

    expect(svcB.getSnapshot().league).toBe('Conquerors of Wraeclast');
    expect(svcB.getSnapshot().divineToExalted).toBe(140);
    expect(svcB.lookupByName('Divine Orb')?.exaltedValue).toBe(140);
  });

  it('keeps uniques that share a name on different base types apart', async () => {
    const service = new PoeNinjaEconomyService(async (url) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () =>
        url.includes('type=UniqueJewels')
          ? {
              lines: [
                { id: 1, name: 'Grand Spectrum', baseType: 'Ruby', exaltedValue: 600 },
                { id: 2, name: 'Grand Spectrum', baseType: 'Emerald', exaltedValue: 1 },
                { id: 3, name: 'Prism of Belief', baseType: 'Diamond', exaltedValue: 5 },
              ],
            }
          : { lines: [] },
      text: async () => '',
    }));
    await service.refresh('Standard');
    const restored = new PoeNinjaEconomyService(async () => {
      throw new Error('offline');
    });
    restored.hydrateCache(JSON.parse(JSON.stringify(service.exportCache())));

    const unique = (name: string, baseType: string) =>
      parsePoE2Item(`Item Class: Jewels\nRarity: Unique\n${name}\n${baseType}\n--------\nItem Level: 80`)!;
    for (const economy of [service, restored]) {
      expect(economy.getSnapshot().entriesCount).toBe(3);
      expect(economy.lookupItem(unique('Grand Spectrum', 'Ruby'))?.exaltedValue).toBe(600);
      expect(economy.lookupItem(unique('Grand Spectrum', 'Emerald'))?.exaltedValue).toBe(1);
      // No price is better than the price of another base
      expect(economy.lookupItem(unique('Grand Spectrum', 'Sapphire'))).toBeUndefined();
      expect(economy.lookupByName('Grand Spectrum')).toBeUndefined();
      expect(economy.lookupByName('Prism of Belief')?.exaltedValue).toBe(5);
      expect(economy.searchEntries('grand spectrum').map((e) => e.id)).toEqual(['1', '2']);
    }
  });

  it('drops a slower download for a league that is no longer selected', async () => {
    const price: Record<string, number> = { A: 1, B: 99 };
    let online = true;
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const svc = new PoeNinjaEconomyService(async (url) => {
      const params = new URL(url).searchParams;
      const league = params.get('league')!;
      if (league === 'B') await gate;
      if (!online || params.get('type') !== 'Currency') return makeRes(false, online ? 404 : 503, {});
      return makeRes(true, 200, { lines: [{ id: 'Chaos Orb', primaryValue: price[league] }] });
    });
    const slow = svc.refresh('B');
    const slowAgain = svc.refresh('B');
    const loaded = await svc.refresh('A');
    release();
    expect(await slow).toBe(loaded);
    await slowAgain;
    expect(svc.getSnapshot()).toBe(loaded);
    expect(svc.lookupByName('Chaos Orb')?.primaryValue).toBe(1);

    // The same when the outdated download fails, or when the new league's prices come from the cache
    online = false;
    const cachedA = svc.exportCache();
    const failing = svc.refresh('B');
    svc.hydrateCache(cachedA);
    await failing;
    expect(svc.getSnapshot()).toMatchObject({ league: 'A', source: 'poe.ninja' });
    expect(svc.lookupByName('Chaos Orb')?.primaryValue).toBe(1);
  });
});
