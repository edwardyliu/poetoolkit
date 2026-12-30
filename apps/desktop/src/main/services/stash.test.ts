import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StashSyncSnapshot } from '@poetoolkit/core';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { loadInitialStashSnapshot, syncStashWithSqliteCache } from './stash.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

function snapshot(overrides: Partial<StashSyncSnapshot> = {}): StashSyncSnapshot {
  return {
    source: 'public-stash-api',
    accountName: 'Exile#1234',
    league: 'Conquerors of Wraeclast',
    syncedAtMs: Date.now(),
    tabs: ['Currency', 'Maps'],
    items: [
      {
        id: 'i1',
        tabName: 'Currency',
        name: 'Exalted Orb',
        baseType: 'Exalted Orb',
        rarity: 'Currency',
        searchableText: 'Exalted Orb',
      },
    ],
    totalReportedByApi: 1,
    ...overrides,
  } as StashSyncSnapshot;
}

let t: TestContext;
beforeEach(async () => {
  t = await createTestContext();
});
afterEach(() => t.cleanup());

describe('syncStashWithSqliteCache', () => {
  it('syncs, stores the snapshot, merges public tabs, and notifies the renderer', async () => {
    const fresh = snapshot();
    t.services.stash.syncStash.mockResolvedValueOnce(fresh);

    const result = await syncStashWithSqliteCache(t.ctx, ' Exile#1234 ');
    expect(result).toBe(fresh);
    expect(t.services.stash.syncStash).toHaveBeenCalledWith({
      accountName: 'Exile#1234',
      league: 'Conquerors of Wraeclast',
      maxItems: 180,
    });
    expect(t.ctx.settings.get().stashSearch.accountName).toBe('Exile#1234');
    expect(t.ctx.settings.get().stashSearch.publicTabOrder).toEqual(['Currency', 'Maps']);
    expect(t.ctx.state.stashSnapshot).toBe(fresh);
    expect(t.ctx.localDb.getStashSnapshot('Exile#1234', 'Conquerors of Wraeclast')?.items).toHaveLength(1);
    expect(t.sent()).toEqual([['event:stashSynced', fresh]]);
  });

  it('serves a fresh SQLite snapshot without a network call unless forced', async () => {
    t.ctx.localDb.saveStashSnapshot(snapshot());
    const cached = await syncStashWithSqliteCache(t.ctx, 'Exile#1234', false);
    expect(cached.items).toHaveLength(1);
    expect(t.services.stash.syncStash).not.toHaveBeenCalled();
    expect(t.ctx.state.stashSnapshot).toBe(cached);

    t.services.stash.syncStash.mockResolvedValueOnce(snapshot({ tabs: [] }));
    await syncStashWithSqliteCache(t.ctx, 'Exile#1234', true);
    expect(t.services.stash.syncStash).toHaveBeenCalledTimes(1);
  });

  it('never lets a partial sync replace a fuller snapshot or count as fresh', async () => {
    const [item] = snapshot().items;
    const items = (count: number) => Array.from({ length: count }, (_, i) => ({ ...item, id: `i${i}` }));
    const error = 'Partial sync (1 items) — network down';
    const partial = (count: number) => snapshot({ items: items(count), truncated: true, error });
    const stored = () => t.ctx.localDb.getStashSnapshot('Exile#1234', 'Conquerors of Wraeclast');

    // Nothing stored yet: the partial result is kept, but the next unforced sync asks again
    t.services.stash.syncStash.mockResolvedValueOnce(partial(1));
    expect(await syncStashWithSqliteCache(t.ctx, 'Exile#1234', false)).toMatchObject({ truncated: true, error });
    expect(stored()?.items).toHaveLength(1);
    const full = snapshot({ items: items(3), syncedAtMs: Date.now() - 60 * 60_000 });
    t.services.stash.syncStash.mockResolvedValueOnce(full);
    expect(await syncStashWithSqliteCache(t.ctx, 'Exile#1234', false)).toBe(full);

    // A fuller snapshot stays, keeps its own age, and the result says the sync was partial
    t.services.stash.syncStash.mockResolvedValueOnce(partial(2));
    const kept = await syncStashWithSqliteCache(t.ctx, 'Exile#1234');
    expect(kept).toMatchObject({ syncedAtMs: full.syncedAtMs, truncated: true, error });
    expect(kept.items).toHaveLength(3);
    expect(t.ctx.state.stashSnapshot).toBe(kept);
    expect(stored()).toMatchObject({ syncedAtMs: full.syncedAtMs, truncated: false });
    expect(stored()?.items).toHaveLength(3);
  });

  it('keeps the previous snapshot when a sync fails with no items', async () => {
    const failed = snapshot({ items: [], error: 'HTTP 429' });
    t.services.stash.syncStash.mockResolvedValueOnce(failed);
    expect(await syncStashWithSqliteCache(t.ctx, 'Exile#1234')).toBe(failed);
    expect(t.ctx.state.stashSnapshot).toBeNull();
    expect(t.ctx.localDb.getLatestStashSnapshot()).toBeNull();
    expect(t.sent()).toEqual([]);
  });
});

describe('loadInitialStashSnapshot', () => {
  it('prefers SQLite and otherwise migrates the legacy JSON file once', () => {
    expect(loadInitialStashSnapshot(t.ctx, t.tmpDir, 'Standard')).toBeNull();

    const legacyPath = path.join(t.tmpDir, 'poetoolkit-stash-snapshot.json');
    fs.writeFileSync(legacyPath, JSON.stringify(snapshot({ league: 'Standard' })));
    const migrated = loadInitialStashSnapshot(t.ctx, t.tmpDir, 'Standard');
    expect(migrated?.league).toBe('Standard');
    expect(fs.existsSync(legacyPath)).toBe(false);
    expect(loadInitialStashSnapshot(t.ctx, t.tmpDir, 'Standard')?.items).toHaveLength(1);
  });

  it('ignores a corrupt legacy file', () => {
    fs.writeFileSync(path.join(t.tmpDir, 'poetoolkit-stash-snapshot.json'), '{not json');
    expect(loadInitialStashSnapshot(t.ctx, t.tmpDir, 'Standard')).toBeNull();
  });
});
