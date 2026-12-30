import { afterEach, describe, it, expect, vi } from 'vitest';
import * as core from '@poetoolkit/core';
import { useToolkitStore as store } from '../src/renderer/src/store/useToolkitStore';
import { inventory, summary, prices, importBuild, exportBuild, leagueSync, demoAccount } from './services';
import route from '../../../examples/routes/navigator.json';

function setup(candidate = route) {
  const data = { entries: [], revision: 0 };
  const run = inventory(data, patch => Object.assign(data, patch),
    async () => new TextEncoder().encode(JSON.stringify(candidate)));
  const edit = (action, params) => run({ action, revision: data.revision, id: route.id, ...params });
  async function install(action = 'sample') {
    const { preview } = await run(action === 'sample' ? { action, sample: 'navigator' } : { action });
    return run({ action: 'commit', token: preview.token, revision: data.revision });
  }
  return { data, run, edit, install };
}

afterEach(() => vi.unstubAllGlobals());

describe('offline demo', () => {
  it('answers league and account detection in the shape the store expects', async () => {
    vi.stubGlobal('window', { poetoolkit: {
      detectLeague: async () => leagueSync(store.getState()), detectStashAccount: async () => demoAccount,
    } });
    const { settings, availableLeagues } = store.getState();
    await store.getState().detectLeagueNow();
    expect(store.getState()).toMatchObject({ settings, availableLeagues });
    expect(store.getState().toast.message).toContain(settings.league);
    await store.getState().detectStashAccount();
    expect(store.getState().toast.message).toContain('Detected account: Demo');
  });

  it('requires consent and preserves progress across updates and rollback', async () => {
    const { data, edit, install } = setup({ ...route, version: '1.1.0' });
    const cards = () => core.routeCards(data.entries, 'Clearfell');
    await install();
    expect(cards()).toEqual([]);
    await edit('grant');
    await edit('done', { card: 'clearfell', item: 'beira', value: true });
    expect(cards()[0].items[0].done).toBe(true);
    await install('preview');
    expect(cards()).toEqual([]);
    await edit('rollback');
    expect(cards()).toEqual([]);
    await edit('grant');
    expect(cards()[0].items[0].done).toBe(true);
    expect(data.entries[0].route.version).toBe(route.version);
  });

  it('rejects outdated edits and duplicate installs', async () => {
    const { edit, install } = setup();
    await install();
    await expect(edit('grant', { revision: 0 })).rejects.toThrow('STALE_REVISION');
    await expect(install()).rejects.toThrow('ALREADY_INSTALLED');
  });

  it('rejects malformed packages without persisting them', async () => {
    const { data, install } = setup({});
    await expect(install('preview')).rejects.toThrow();
    expect(data.entries).toEqual([]);
  });

  it.each(['xml', 'code'])('round trips %s and recalculates on level change', async mode => {
    const doc = core.createBlankPobBuild({ id: 'one', name: 'Demo', level: 42, className: 'Witch' });
    const input = await exportBuild(doc, mode);
    const restored = await importBuild({ input, mode });
    expect(summary(restored)).toMatchObject({ unmetRequirements: [], skillBreakdown: [], warnings: [] });
    expect(restored.level).toBe(42);
    expect(summary(restored).life).toBeGreaterThan(summary({ ...doc, level: 1 }).life);
  });

  it('uses the parsed item in every simulated listing', () => {
    const item = core.parsePoE2Item(core.POE2_SAMPLE_ITEMS[0].clipboardText);
    expect(prices({ item }).listings.map(l => l.baseType)).toEqual(Array(3).fill(item.baseType));
  });
});
