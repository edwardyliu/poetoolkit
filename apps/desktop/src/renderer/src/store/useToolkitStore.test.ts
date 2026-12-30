import { afterEach, expect, it, vi } from 'vitest';
import { createBlankPobBuild, createDefaultPluginRegistry } from '@poetoolkit/core';
import { setRendererDebugLogging } from '../lib/debug-log.js';
import { useToolkitStore as store } from './useToolkitStore.js';

afterEach(() => {
  vi.unstubAllGlobals();
  store.setState(store.getInitialState(), true);
});

function bridge() {
  const initial = store.getInitialState();
  const handlers = new Map<string, Set<(value: unknown) => void>>();
  const getInitialState = vi.fn(async () => initial);
  const parseItemText = vi.fn(async () => null);
  const getDatabaseStats = vi.fn(async () => null);
  const api = new Proxy({ getInitialState, parseItemText, getDatabaseStats }, {
    get(target, key: string) {
      if (!key.startsWith('on')) return Reflect.get(target, key);
      return (cb: (value: unknown) => void) => {
        const set = handlers.get(key) ?? new Set();
        handlers.set(key, set);
        set.add(cb);
        return () => set.delete(cb);
      };
    },
  });
  vi.stubGlobal('window', { poetoolkit: api });
  const emit = (name: string, value: unknown) => handlers.get(name)?.forEach(cb => cb(value));
  const zone = (zoneName: string) => emit('onGameLogEvent', { type: 'zone-entered', zoneName });
  return { api, handlers, emit, zone };
}

it('subscribes only once when StrictMode starts the store twice', async () => {
  const { api, handlers } = bridge();
  const { initialize } = store.getState();
  await Promise.all([initialize(), initialize()]);
  expect(api.getInitialState).toHaveBeenCalledTimes(1);
  expect(handlers.get('onHotkeyTriggered')?.size).toBe(1);
});

it('keeps fresh zone and attachment events while loading the initial snapshot', async () => {
  const { emit, zone } = bridge();
  const loading = store.getState().initialize();
  zone('Clearfell');
  emit('onGameLogEvent', {
    type: 'level-up', characterName: 'Player', className: 'Monk', level: 42, isOwnCharacter: true,
  });
  emit('onOverlayStatus', { ...store.getState().overlayStatus, gameAttached: true, mode: 'hud-passthrough' });
  await loading;
  expect(store.getState().currentZone).toBe('Clearfell');
  expect(store.getState().characterLevel).toMatchObject({ characterName: 'Player', level: 42 });
  expect(store.getState().overlayStatus.gameAttached).toBe(true);
});

it('starts without waiting for the sample item and applies events sent before the snapshot', async () => {
  const { api, emit } = bridge();
  api.parseItemText.mockReturnValue(new Promise(() => {}));
  const initial = store.getInitialState();
  const loading = store.getState().initialize();
  emit('onUpdateStatus', { ...initial.updateState, status: 'checking' });
  emit('onUpdateStatus', { ...initial.updateState, status: 'up-to-date' });
  emit('onHotkeyTriggered', { action: 'openSettings', activeModule: 'settings' });
  emit('onLeagueSync', {
    availableLeagues: ['Hardcore'], leagueDetection: initial.leagueDetection,
    settings: { ...initial.settings, league: 'Hardcore' },
  });
  await loading;
  expect(store.getState().initialized).toBe(true);
  expect(store.getState().updateState.status).toBe('up-to-date');
  expect(store.getState().settings.league).toBe('Hardcore');
  expect(store.getState().activeTab).toBe('settings');
});

it('shows the sample item only while nothing was captured, and survives its failure', async () => {
  const { api, emit } = bridge();
  const sample = { item: { name: 'Sample' }, matchedStatIds: {} };
  const captured = { item: { name: 'Captured' }, matchedStatIds: {} };
  api.parseItemText.mockResolvedValueOnce(sample as never);
  await store.getState().initialize();
  await vi.waitFor(() => expect(store.getState().parsedItemResult).toBe(sample));

  store.setState(store.getInitialState(), true);
  let finish: (value: unknown) => void = () => {};
  api.parseItemText.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }) as never);
  await store.getState().initialize();
  emit('onHotkeyTriggered', { action: 'priceCheck', activeModule: 'price-check', capturedItem: captured });
  finish(sample);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(store.getState().parsedItemResult).toBe(captured);

  store.setState(store.getInitialState(), true);
  // Vitest fails the run if this rejection is left unhandled.
  api.parseItemText.mockRejectedValueOnce(new Error('offline'));
  await store.getState().initialize();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(store.getState()).toMatchObject({ initialized: true, parsedItemResult: null });
});

it('rebuilds the links of a captured item after a league sync', async () => {
  const { api, emit } = bridge();
  await store.getState().initialize();
  const item = { rawText: 'item text' };
  emit('onHotkeyTriggered', {
    action: 'priceCheck', activeModule: 'price-check', capturedItem: { item, matchedStatIds: {}, links: 'old' },
  });
  expect(store.getState().autoSearchItem).toBe(item);
  api.parseItemText.mockResolvedValueOnce({ item: { ...item }, matchedStatIds: {}, links: 'new' } as never);
  const { leagueDetection, settings } = store.getState();
  emit('onLeagueSync', { availableLeagues: [], leagueDetection, settings: { ...settings, league: 'Hardcore' } });
  await vi.waitFor(() => expect(store.getState().parsedItemResult?.links).toBe('new'));
  expect(store.getState().parsedItemResult?.item).toBe(item);
  expect(api.parseItemText).toHaveBeenLastCalledWith('item text');
});

it('preserves the stash search on repeated reports of the same zone', async () => {
  const { zone } = bridge();
  await store.getState().initialize();
  zone('Hideout');
  store.getState().setActiveStashRegex('boots');
  zone('Hideout');
  expect(store.getState().activeStashRegex).toBe('boots');
  zone('Clearfell');
  expect(store.getState().activeStashRegex).toBe('');
});

it('keeps HUD widgets hidden until the zone changes or the player levels up', async () => {
  const { emit, zone } = bridge();
  await store.getState().initialize();
  zone('Clearfell Encampment');
  store.setState({ presetBarHiddenZone: 'Clearfell Encampment', nextPassivesHudHidden: true });
  zone('Clearfell Encampment');
  expect(store.getState()).toMatchObject({
    presetBarHiddenZone: 'Clearfell Encampment', nextPassivesHudHidden: true,
  });
  zone('Clearfell');
  expect(store.getState()).toMatchObject({ presetBarHiddenZone: null, nextPassivesHudHidden: true });
  emit('onGameLogEvent', {
    type: 'level-up', characterName: 'Player', className: 'Monk', level: 42, isOwnCharacter: true,
  });
  expect(store.getState().nextPassivesHudHidden).toBe(false);
});

it('retries failed startup without leaving listeners behind', async () => {
  const { api, handlers } = bridge();
  api.getInitialState.mockRejectedValueOnce(new Error('unavailable'));
  await expect(store.getState().initialize()).rejects.toThrow('unavailable');
  expect([...handlers.values()].every(set => set.size === 0)).toBe(true);
  await store.getState().initialize();
  expect(handlers.get('onGameLogEvent')?.size).toBe(1);
});

it('ignores unclassified party levels when the build plugin is disabled', async () => {
  const { emit } = bridge();
  await store.getState().initialize();
  const before = store.getState().characterLevel;
  emit('onGameLogEvent', { type: 'level-up', characterName: 'Other', className: 'Monk', level: 99 });
  expect(store.getState().characterLevel).toEqual(before);
  expect(store.getState().pobLevelUpPulse).toBeNull();
});

it('starts empty search drafts on the configured defaults and keeps searches in progress', async () => {
  const { api } = bridge();
  const plugins = createDefaultPluginRegistry().listSnapshots().map((p) => ({
    ...p, config: { ...p.config, defaultTarget: 'stash', defaultCategory: 'Boss' },
  }));
  api.getInitialState.mockResolvedValue({ ...store.getInitialState(), plugins });
  await store.getState().initialize();
  expect(store.getState().regexDraft.target).toBe('stash');
  expect(store.getState().wikiSearchDraft.category).toBe('Boss');

  store.setState(store.getInitialState(), true);
  api.getInitialState.mockResolvedValue({
    ...store.getInitialState(), plugins,
    persistedDrafts: {
      regexDraft: { target: 'vendor', baseItems: ['Any Boots'] },
      wikiSearchDraft: { query: 'uncut', category: 'Currency' },
    },
  } as never);
  await store.getState().initialize();
  expect(store.getState().regexDraft.target).toBe('vendor');
  expect(store.getState().wikiSearchDraft.category).toBe('Currency');
});

const build = createBlankPobBuild({ id: 'a', name: 'A' });
const deferred = () => {
  let resolve: (value: unknown) => void = () => {};
  let reject: (reason: Error) => void = () => {};
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const summary = (totalDps: number) => ({ totalDps }) as never;

it('keeps the newest build edit when an older save answers late', async () => {
  const [one, two] = [deferred(), deferred()];
  vi.stubGlobal('window', {
    poetoolkit: { pobSaveBuild: vi.fn().mockReturnValueOnce(one.promise).mockReturnValueOnce(two.promise) },
  });
  store.setState({ pobActiveBuild: build });
  const save = (notes: string) =>
    store.getState().pobSaveBuild({ ...store.getState().pobActiveBuild!, notes });
  const first = save('one');
  const second = save('two');
  expect(store.getState().pobActiveBuild?.notes).toBe('two');
  one.resolve({ doc: { ...build, notes: 'one' }, summary: summary(1), builds: [] });
  await first;
  expect(store.getState().pobActiveBuild?.notes).toBe('two');
  two.resolve({ doc: { ...build, notes: 'two' }, summary: summary(2), builds: [] });
  await second;
  expect(store.getState().pobActiveBuild?.notes).toBe('two');
  expect(store.getState().pobActiveSummary?.totalDps).toBe(2);
});

it('keeps an equipped item when the build is edited before the equip answers', async () => {
  const equipped = deferred();
  // Main's saved build. Equips and tree edits change it there; a save replaces it.
  let saved = build;
  const pobSaveBuild = vi.fn(async (doc: typeof build) => {
    saved = doc;
    return { doc, summary: null, builds: [] };
  });
  vi.stubGlobal('window', {
    poetoolkit: {
      pobSaveBuild,
      pobEquipItem: async () => {
        saved = { ...saved, items: [{ id: 1 } as never] };
        const doc = saved;
        await equipped.promise;
        return { doc, summary: summary(1), builds: [], summaryPending: true };
      },
      pobUpdatePassives: async () => {
        saved = { ...saved, level: 60 };
        return { doc: saved, summary: null, builds: [], summaryPending: true };
      },
    },
  });
  store.setState({ pobActiveBuild: build, pobActiveSummary: null });
  const { pobEquipItem, pobUpdatePassives, pobSaveBuild: save } = store.getState();
  const equip = pobEquipItem({ buildId: 'a', slot: 'Weapon 1', rawOrPobItemText: 'x' });
  // The answer to a tree edit made meanwhile is newer, so the equip answer alone is not shown.
  const level = pobUpdatePassives({ buildId: 'a', level: 60 });
  const notes = save((doc) => ({ ...doc, notes: 'boss' }));
  const name = save((doc) => ({ ...doc, name: `${doc.name}!` }));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(pobSaveBuild).not.toHaveBeenCalled();
  equipped.resolve(null);
  expect(await equip).toBe(true);
  await Promise.all([level, notes, name]);
  for (const doc of [saved, store.getState().pobActiveBuild!]) {
    expect(doc).toMatchObject({ items: [{ id: 1 }], level: 60, notes: 'boss', name: 'A!' });
  }
});

it('saves a waiting edit to its own build when another one is shown meanwhile', async () => {
  const equipped = deferred();
  const withItem = { ...build, items: [{ id: 1 } as never] };
  const pobSaveBuild = vi.fn(async (doc: unknown) => ({ doc, summary: null, builds: [] }));
  vi.stubGlobal('window', {
    poetoolkit: { pobSaveBuild, pobEquipClipboardItem: () => equipped.promise, pobGetBuild: async () => ({ doc: withItem }) },
  });
  store.setState({ pobActiveBuild: build });
  const equip = store.getState().pobEquipClipboardItem();
  const save = store.getState().pobSaveBuild((doc) => ({ ...doc, notes: 'boss' }));
  store.setState({ pobActiveBuild: { ...build, id: 'b' } });
  equipped.resolve({ doc: withItem, summary: null, builds: [], summaryPending: true });
  await Promise.all([equip, save]);
  expect(pobSaveBuild.mock.calls[0][0]).toEqual({ ...withItem, notes: 'boss' });
  expect(store.getState().pobActiveBuild).toMatchObject({ id: 'b', notes: '' });
});

it('shows a failed background calculation', async () => {
  const { emit } = bridge();
  await store.getState().initialize();
  emit('onPobActiveBuildChanged', { build, summary: null, builds: [], calculationError: 'No runtime' });
  expect(store.getState().toast).toMatchObject({ message: expect.stringContaining('No runtime'), tone: 'warn' });
});

it.each([
  ["Error invoking remote method 'pob:equipClipboardItem': Error: Clipboard is empty.", 'Clipboard is empty.'],
  ["Error invoking remote method 'pob:equipClipboardItem': PobEngineError: Timed out.", 'Timed out.'],
  ["Error invoking remote method 'pob:equipClipboardItem': ", 'Unable to equip clipboard item.'],
  ['Clipboard is empty.', 'Clipboard is empty.'],
])('shows the message of a failed call without the IPC wrapper: %s', async (thrown, shown) => {
  vi.stubGlobal('window', {
    poetoolkit: {
      pobEquipClipboardItem: async () => { throw new Error(thrown); },
      pobGetActiveBuild: async () => null,
    },
  });
  await store.getState().pobEquipClipboardItem();
  expect(store.getState().toast?.message).toBe(shown);
});

it('names the Price Check hotkey that is set when the clipboard has no item', async () => {
  vi.stubGlobal('window', { poetoolkit: { captureClipboardItem: async () => ({ item: null }) } });
  const { settings, captureClipboardItem } = store.getState();
  for (const [priceCheck, shown] of [['Alt+Q', 'press Alt+Q.'], ['', 'press the Price Check hotkey.']]) {
    store.setState({ settings: { ...settings, hotkeys: { ...settings.hotkeys, priceCheck } } });
    await captureClipboardItem();
    expect(store.getState().toast?.message).toContain(shown);
  }
});

it('ignores a save response for a build that is no longer shown', async () => {
  const saved = deferred();
  vi.stubGlobal('window', { poetoolkit: { pobSaveBuild: () => saved.promise } });
  store.setState({ pobActiveBuild: build, pobActiveSummary: null });
  const pending = store.getState().pobSaveBuild({ ...build, notes: 'x' });
  store.setState({ pobActiveBuild: { ...build, id: 'b' } });
  saved.resolve({ doc: { ...build, notes: 'x' }, summary: summary(1), builds: [] });
  await pending;
  expect(store.getState().pobActiveBuild?.id).toBe('b');
  expect(store.getState().pobActiveSummary).toBeNull();
});

it('reloads the build from Main when a save fails', async () => {
  vi.stubGlobal('window', {
    poetoolkit: {
      pobSaveBuild: async () => { throw new Error('too large'); },
      pobGetActiveBuild: async () => ({ doc: build, summary: null }),
    },
  });
  store.setState({ pobActiveBuild: build });
  await store.getState().pobSaveBuild({ ...build, notes: 'lost' });
  expect(store.getState().pobActiveBuild?.notes).toBe('');
  expect(store.getState().toast?.message).toBe('too large');
});

it('keeps the build on screen when another one is created without activating it', async () => {
  const doc = { ...build, id: 'new' };
  const pobCreateBuild = vi.fn(async () => ({ doc, summary: null, builds: [{ id: 'a' }, { id: 'new' }] }));
  vi.stubGlobal('window', { poetoolkit: { pobCreateBuild } });
  store.setState({ pobActiveBuild: build });
  expect(await store.getState().pobCreateBuild({ activate: false })).toBe(true);
  expect(store.getState().pobActiveBuild?.id).toBe('a');
  expect(store.getState().pobBuilds).toHaveLength(2);
  expect(await store.getState().pobCreateBuild()).toBe(true);
  expect(store.getState().pobActiveBuild?.id).toBe('new');
  pobCreateBuild.mockRejectedValue(new Error('disk full'));
  expect(await store.getState().pobCreateBuild()).toBe(false);
});

it('shows the build chosen last when an earlier choice answers late', async () => {
  const slow = deferred();
  const reply = (id: string) => ({ doc: { ...build, id }, summary: null, builds: [{ id }] });
  vi.stubGlobal('window', {
    poetoolkit: {
      pobSetActiveBuild: vi.fn((id: string) => (id === 'a' ? slow.promise : Promise.resolve(reply(id)))),
      pobImportBuild: async () => reply('imported'),
      pobCloneBuild: async () => reply('clone'),
      pobCreateBuild: async () => reply('new'),
      pobDeleteBuild: async () => ({ builds: [{ id: 'left' }], activeBuild: { ...build, id: 'left' }, activeSummary: null }),
    },
  });
  const { pobSelectBuild, pobImportBuild, pobCloneBuild, pobCreateBuild, pobDeleteBuild } = store.getState();
  const late = [];
  for (const [id, act] of [
    ['b', () => pobSelectBuild('b')],
    ['imported', () => pobImportBuild({ mode: 'xml', input: '<x/>' })],
    ['clone', () => pobCloneBuild('b')],
    ['new', () => pobCreateBuild()],
    ['left', () => pobDeleteBuild('b')],
  ] as const) {
    late.push([id, pobSelectBuild('a'), await act()] as const);
    expect(store.getState().pobActiveBuild?.id).toBe(id);
  }
  slow.resolve(reply('a'));
  await Promise.all(late.map(([, pending]) => pending));
  expect(store.getState().pobActiveBuild?.id).toBe('left');
  expect(store.getState().pobBuilds).toEqual([{ id: 'left' }]);
});

it('stays busy until the last of several PoB actions ends', async () => {
  const imported = deferred();
  vi.stubGlobal('window', {
    poetoolkit: {
      pobImportBuild: () => imported.promise,
      pobSaveBuild: async (doc: unknown) => ({ doc, summary: null, builds: [] }),
      pobEquipItem: async () => ({ doc: build, summary: null, builds: [] }),
    },
  });
  store.setState({ pobActiveBuild: build });
  const { pobImportBuild, pobSaveBuild, pobEquipItem } = store.getState();
  const pending = pobImportBuild({ mode: 'xml', input: '<x/>' });
  await pobSaveBuild((doc) => ({ ...doc, notes: 'x' }));
  expect(store.getState().pobBusy).toBe(true);
  await pobEquipItem({ buildId: 'a', slot: 'Helmet', rawOrPobItemText: 'x' });
  expect(store.getState().pobBusy).toBe(true);
  imported.resolve({ doc: build, summary: null, builds: [] });
  await pending;
  expect(store.getState().pobBusy).toBe(false);
});

it('reloads the passive tree after an install that keeps the runtime version', async () => {
  const { emit } = bridge();
  await store.getState().initialize();
  const status = { ...store.getState().pobRuntimeStatus, activeVersion: '0.26.0' };
  const pobTreeGraph = { runtimeVersion: '0.26.0' } as never;
  store.setState({ pobTreeGraph });
  emit('onPobRuntimeStatus', { ...status, updateStatus: 'verifying-smoke' });
  expect(store.getState().pobTreeGraph).toBe(pobTreeGraph);
  emit('onPobRuntimeStatus', { ...status, updateStatus: 'ready' });
  expect(store.getState().pobTreeGraph).toBeNull();
  store.setState({ pobTreeGraph });
  emit('onPobRuntimeStatus', { ...status, updateStatus: 'ready' });
  expect(store.getState().pobTreeGraph).toBe(pobTreeGraph);
});

it('logs that a toast was shown without its text, which can name the account', () => {
  const logDebugAction = vi.fn();
  vi.stubGlobal('window', { poetoolkit: { logDebugAction } });
  setRendererDebugLogging(true);
  store.getState().showToast('Detected account: Jane#1234', 'warn');
  setRendererDebugLogging(false);
  expect(store.getState().toast?.message).toBe('Detected account: Jane#1234');
  expect(logDebugAction).toHaveBeenCalledExactlyOnceWith('UI', 'toast', { tone: 'warn' }, 'warn');
});

it('warns when a stash sync stopped part-way, even when it has items to show', async () => {
  const { api } = bridge();
  const partial = {
    accountName: 'Exile#1234', league: 'Standard', syncedAtMs: 1, tabs: [{}], items: [{}], totalReportedByApi: 9,
    truncated: true, error: 'Partial sync (1 items) — network down',
  };
  vi.stubGlobal('window', { poetoolkit: { getInitialState: api.getInitialState, syncPublicStash: async () => partial } });
  await store.getState().syncPublicStash();
  expect(store.getState().toast).toMatchObject({ message: partial.error, tone: 'warn' });
  expect(store.getState().stashSnapshot).toBe(partial);
});
