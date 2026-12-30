import React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createBlankPobBuild, createDefaultPluginRegistry, type PobBuildDocument } from '@poetoolkit/core';
import { mount, unmountAll } from '../../testing/mount.js';
import { useToolkitStore as store } from '../../store/useToolkitStore.js';
import { ItemUpgradeDeltaCard } from './ItemUpgradeDeltaCard.js';
import { NextPassiveNodesHud } from './NextPassiveNodesHud.js';
import { PassiveTreeOverlay } from './PassiveTreeOverlay.js';
import { PobMigrationGuide } from './PobMigrationGuide.js';
import { PobPanel } from './PobPanel.js';

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...(await import('../../testing/mount.js')).hooks,
}));
vi.mock('../../store/useToolkitStore.js', async (importOriginal) => {
  const { useToolkitStore } = await importOriginal<typeof import('../../store/useToolkitStore.js')>();
  const select = (selector = (state: ReturnType<typeof useToolkitStore.getState>) => state) =>
    selector(useToolkitStore.getState());
  return { useToolkitStore: Object.assign(select, useToolkitStore) };
});
vi.mock('./PassiveTreeCanvas.js', () => ({ PassiveTreeCanvas: 'canvas' }));

const graph = {
  version: '1_0', runtimeVersion: '1', bounds: { minX: 0, maxX: 1, minY: 0, maxY: 1 }, classes: [],
  nodes: [1, 2, 3].map((id) => ({
    id, name: `Node ${id}`, kind: 'normal', x: 0, y: 0, group: 1, orbit: 0, orbitIndex: 0, stats: [],
    neighbors: [id - 1, id + 1].filter((n) => n > 0 && n < 4),
  })),
} as never;

const blank = createBlankPobBuild({ id: 'a', name: 'Target', level: 50 });
const spec = blank.treeSpecs[0];
const staged: PobBuildDocument = {
  ...blank,
  activeSpecIndex: 1,
  treeSpecs: [
    { ...spec, title: 'Early', nodes: [1] },
    { ...spec, title: 'Mid', nodes: [1, 2] },
    { ...spec, title: 'Late', nodes: [1, 2, 3] },
  ],
};
const meta = (doc: PobBuildDocument) => ({ ...doc, isActive: true }) as never;

const api = {
  setOverlayMousePassthrough: vi.fn(),
  pobUpdatePassives: vi.fn(),
  pobCreateBuild: vi.fn(),
  pobSaveBuild: vi.fn(),
  pobEquipItem: vi.fn(),
  pobGetTreeGraph: vi.fn(),
  pobGetActiveBuild: vi.fn(async () => null),
  pobGetBuild: vi.fn(),
  pobListSnapshots: vi.fn(async (): Promise<unknown[]> => []),
  pobSaveSnapshot: vi.fn(),
  pobRestoreSnapshot: vi.fn(),
  pobDeleteSnapshot: vi.fn(),
  pobDeleteBuild: vi.fn(),
  pobGetMigrationProgress: vi.fn(async () => []),
};

beforeAll(() => vi.stubGlobal('React', React));
beforeEach(() => {
  vi.resetAllMocks();
  api.pobListSnapshots.mockResolvedValue([]);
  api.pobGetMigrationProgress.mockResolvedValue([]);
  api.pobGetActiveBuild.mockResolvedValue(null);
  const events = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('window', { poetoolkit: api, ...events });
  vi.stubGlobal('document', events);
  store.setState({ plugins: createDefaultPluginRegistry().listSnapshots() });
});
afterEach(() => {
  unmountAll();
  store.setState(store.getInitialState(), true);
});
afterAll(() => vi.unstubAllGlobals());

const show = (doc: PobBuildDocument) =>
  store.setState({ pobActiveBuild: doc, pobBuilds: [meta(doc)], pobTreeGraph: graph });
const guide = () => <PobMigrationGuide targetBuild={store.getState().pobActiveBuild!} targetSummary={null} />;
const toast = () => store.getState().toast?.message;

/** The guide reads its target from props, so it is mounted under a parent that follows the store. */
function Guide() {
  return guide();
}

it('queues migration nodes on the stage being migrated from and keeps the plan on screen', async () => {
  show(staged);
  const view = mount(<Guide />);
  api.pobUpdatePassives.mockImplementation(async ({ specIndex }) => ({
    doc: { ...staged, activeSpecIndex: specIndex }, summary: null, builds: [], summaryPending: true,
  }));
  view.click('Queue 1 Nodes to HUD');
  expect(api.pobUpdatePassives).toHaveBeenCalledWith({ buildId: 'a', specIndex: 0, plannedNodes: [2] });
  await view.settle();
  expect(store.getState().pobActiveBuild?.activeSpecIndex).toBe(0);
  expect(toast()).toContain('Queued 1 passives');
  expect(view.query('Queue 1 Nodes to HUD')).toBeDefined();
});

it('reports a failed queue and offers none without a stage to queue on', async () => {
  show(staged);
  const view = mount(<Guide />);
  api.pobUpdatePassives.mockRejectedValue(new Error('disabled'));
  view.click('Queue 1 Nodes to HUD');
  await view.settle();
  expect(toast()).toBe('disabled');
  view.click('Current Progress');
  expect(view.all().some((n) => n.props.title === view.get('Tree Diff').props.title)).toBe(true);
  expect(view.query('Queue 2 Nodes to HUD')).toBeUndefined();
});

it('keeps the chosen stages when the build list refreshes', () => {
  show(staged);
  const view = mount(<Guide />);
  const stages = () => view.all().filter((n) => n.type === 'select').map((n) => n.props.value);
  const [from, to] = view.all().filter((n) => n.type === 'select');
  (from.props.onChange as (e: unknown) => void)({ target: { value: '0' } });
  (to.props.onChange as (e: unknown) => void)({ target: { value: '2' } });
  expect(stages()).toEqual([0, 2]);
  store.setState({ pobBuilds: [meta(staged), meta({ ...blank, id: 'b' })] });
  expect(stages()).toEqual([0, 2]);
  store.setState({ pobActiveBuild: { ...staged, activeSpecIndex: 2 } });
  expect(stages()).toEqual([1, 2]);
});

it('names each migration phase button by its own content', () => {
  show(staged);
  const phases = mount(<Guide />).all().filter((n) => n.type === 'button' && 'aria-expanded' in n.props);
  expect(phases.length).toBeGreaterThan(1);
  expect(phases.every((n) => n.props['aria-label'] === undefined && n.props['aria-expanded'] === true)).toBe(true);
});

it('only reports a created profile when the build was created', async () => {
  show(blank);
  const view = mount(<Guide />);
  api.pobCreateBuild.mockRejectedValueOnce(new Error('disk full'));
  view.click('Snapshot My Character Build');
  await view.settle();
  expect(toast()).toBe('disk full');
});

it('drops the chosen ascendancy when the next build has another class', () => {
  const witch: PobBuildDocument = { ...blank, className: 'Witch', ascendancyName: 'Infernalist' };
  show(witch);
  api.pobCreateBuild.mockReturnValue(new Promise(() => {}));
  const view = mount(<Guide />);
  const ascendancy = () => view.all().filter((n) => n.type === 'select').at(-1)!;
  (ascendancy().props.onChange as (e: unknown) => void)({ target: { value: 'Infernalist' } });
  expect(ascendancy().props.value).toBe('Infernalist');
  show({ ...blank, id: 'b', className: 'Ranger', ascendancyName: 'Deadeye' });
  expect(ascendancy().props.value).toBe('None');
  view.click('Snapshot My Character Build');
  expect(api.pobCreateBuild.mock.calls[0][0]).toMatchObject({ className: 'Ranger', ascendancyName: 'None' });
});

it('diffs the tree against the selected To Stage, read-only while it is not the active one', () => {
  show({ ...staged, activeSpecIndex: 1 });
  const view = mount(<Guide />);
  const to = view.all().filter((n) => n.type === 'select')[1];
  (to.props.onChange as (e: unknown) => void)({ target: { value: '2' } });
  view.click('Tree Diff');
  expect(store.getState().pobTreeCompareOverride).toMatchObject({ nodes: [1], specIndex: 2 });

  const overlay = mount(<PassiveTreeOverlay />);
  const canvas = () => overlay.all().find((n) => n.type === 'canvas')!.props;
  expect(canvas()).toMatchObject({ allocatedNodes: [1, 2, 3], compareSpecNodes: [1], buildId: undefined });
  expect(canvas().onEditTree).toBeUndefined();
  expect(overlay.text()).toContain('Late (view only)');
  overlay.click('Clear migration diff');
  expect(canvas()).toMatchObject({ allocatedNodes: [1, 2], buildId: 'a' });
  expect(canvas().onEditTree).toBeTypeOf('function');
});

it('drops the migration diff when the overlay closes by any route', () => {
  show(staged);
  store.setState({
    fullViewportOverlayPluginId: 'pob',
    pobTreeCompareOverride: { label: 'Early', nodes: [1], specIndex: 2 },
  });
  mount(<PassiveTreeOverlay />).unmount();
  expect(store.getState().pobTreeCompareOverride).not.toBeNull();
  const overlay = mount(<PassiveTreeOverlay />);
  store.getState().setFullViewportOverlay(null);
  overlay.unmount();
  expect(store.getState().pobTreeCompareOverride).toBeNull();
});

it.each([
  ['panel', () => <PobPanel />],
  ['overlay', () => <PassiveTreeOverlay />],
] as const)('shows a failed tree load in the %s and retries it', async (where, element) => {
  show(blank);
  store.setState({ pobTreeGraph: null });
  api.pobGetTreeGraph.mockRejectedValueOnce(new Error('No runtime installed.')).mockResolvedValueOnce(graph);
  const view = mount(element());
  if (where === 'panel') view.click('Passives (0)');
  await view.settle();
  expect(view.text()).toContain('No runtime installed.');
  view.click('Retry');
  await view.settle();
  expect(view.text()).not.toContain('No runtime installed.');
  expect(view.all().some((n) => n.type === 'canvas')).toBe(true);
});

// ---- Passive tree versions ----

const versioned = (id: string, treeVersion: string, nodes = [1]): PobBuildDocument => ({
  ...blank, id, treeSpecs: [{ ...spec, treeVersion, nodes, plannedNodes: [2] }],
});
/** Main's answer: the asked version, or the latest tree for one it does not know. */
const treeOf = (version?: string) =>
  ({ ...(graph as object), version: ['0_4', '1_0'].includes(version ?? '') ? version : '1_0' }) as never;
const askedTrees = () => api.pobGetTreeGraph.mock.calls.map(([version]) => version);
const drawn = (view: ReturnType<typeof mount>) =>
  view.all().filter((n) => n.type === 'canvas').map((n) => (n.props.graph as { version: string }).version);

it.each([
  ['panel', () => <PobPanel />],
  ['overlay', () => <PassiveTreeOverlay />],
  ['HUD', () => <NextPassiveNodesHud />],
] as const)('loads the tree version of the build shown in the %s and follows a build switch', async (where, element) => {
  store.setState({ pobActiveBuild: versioned('a', '0_4') });
  api.pobGetTreeGraph.mockImplementation(async (version) => treeOf(version));
  const view = mount(element());
  if (where === 'panel') view.click('Passives (1)');
  // What each view draws from the tree: the canvas, or the HUD's list of nodes.
  const shows = () => (where === 'HUD' ? view.text().includes('Node 2') : drawn(view).length > 0);
  await view.settle();
  expect(askedTrees()).toEqual(['0_4']);
  expect(shows()).toBe(true);
  store.setState({ pobActiveBuild: versioned('b', '1_0') });
  expect(shows()).toBe(false);
  await view.settle();
  expect(shows()).toBe(true);
  await view.settle();
  expect(askedTrees()).toEqual(['0_4', '1_0']);
  expect(store.getState().pobTreeGraph?.version).toBe('1_0');
});

it('plans a migration on the tree of the To Stage, not on that of the stage on screen', async () => {
  const [early] = versioned('a', '0_4').treeSpecs;
  const [late] = versioned('a', '1_0', [1, 2]).treeSpecs;
  // Node 2 exists only in the newer tree, as a notable, which the plan names.
  const [first, second] = (graph as unknown as { nodes: object[] }).nodes;
  api.pobGetTreeGraph.mockImplementation(async (version) => ({
    ...(treeOf(version) as object),
    nodes: version === '0_4' ? [{ ...first, neighbors: [] }] : [first, { ...second, kind: 'notable', neighbors: [1] }],
  }));
  store.setState({ pobActiveBuild: { ...blank, treeSpecs: [early, late] } });
  const view = mount(<PobPanel />);
  view.click('Migrate Guide');
  await view.settle();
  view.click('Earlier Stage (2)');
  const [, to] = view.all().filter((n) => n.type === 'select' && n.props.value !== undefined).slice(-2);
  (to.props.onChange as (e: unknown) => void)({ target: { value: '1' } });
  await view.settle();
  expect(askedTrees()).toEqual(['0_4', '1_0']);
  expect(store.getState().pobTreeGraph?.version).toBe('0_4');
  expect(view.text()).toContain('Node 2');
  // The HUD follows the early stage, whose tree lacks the node.
  expect(view.get('Queue 1 Nodes to HUD').props.disabled).toBe(true);
});

it('reloads the tree of the To Stage after a reinstall, and after a failed load', async () => {
  const [early] = versioned('a', '0_4').treeSpecs;
  const [late] = versioned('a', '1_0', [1, 2]).treeSpecs;
  store.setState({ pobActiveBuild: { ...blank, treeSpecs: [early, late] }, pobTreeGraph: treeOf('0_4') });
  api.pobGetTreeGraph.mockRejectedValueOnce(new Error('Timed out.')).mockImplementation(async (v) => treeOf(v));
  const view = mount(<Guide />);
  view.click('Earlier Stage (2)');
  const showToStage = async (index: string) => {
    const to = view.all().filter((n) => n.type === 'select')[1];
    (to.props.onChange as (e: unknown) => void)({ target: { value: index } });
    await view.settle();
    await view.settle();
  };
  await showToStage('1');
  expect(view.text()).toContain('Timed out.');
  await showToStage('0');
  await showToStage('1');
  expect(view.text()).not.toContain('Timed out.');
  expect(askedTrees()).toEqual(['1_0', '1_0']);

  // The same release from another repository keeps the version.
  for (const updateStatus of ['verifying-smoke', 'ready'] as const) {
    store.setState({ pobRuntimeStatus: { ...store.getState().pobRuntimeStatus, updateStatus } });
    await view.settle();
  }
  await view.settle();
  expect(askedTrees()).toEqual(['1_0', '1_0', '1_0']);
});

it('shows why the tree of the To Stage could not be loaded', async () => {
  const [early] = versioned('a', '0_4').treeSpecs;
  const [late] = versioned('a', '1_0', [1, 2]).treeSpecs;
  store.setState({ pobActiveBuild: { ...blank, treeSpecs: [early, late] }, pobTreeGraph: treeOf('0_4') });
  api.pobGetTreeGraph.mockRejectedValue(new Error('No runtime installed.'));
  const view = mount(<Guide />);
  view.click('Earlier Stage (2)');
  const [, to] = view.all().filter((n) => n.type === 'select');
  (to.props.onChange as (e: unknown) => void)({ target: { value: '1' } });
  await view.settle();
  await view.settle();
  expect(askedTrees()).toEqual(['1_0']);
  expect(view.text()).toContain('No runtime installed.');
});

it('does not reload the tree in turns when the overlay diff shows a stage of another version', async () => {
  const [early] = versioned('a', '0_4').treeSpecs;
  const [late] = versioned('a', '1_0', [1, 2]).treeSpecs;
  store.setState({ pobActiveBuild: { ...blank, treeSpecs: [early, late] } });
  api.pobGetTreeGraph.mockImplementation(async (version) => treeOf(version));
  const panel = mount(<PobPanel />);
  panel.click('Passives (1)');
  await panel.settle();
  store.getState().setPobTreeCompareOverride({ label: 'Early', nodes: [1], specIndex: 1 });
  store.getState().setPobTreeOverlayOpen(true);
  const overlay = mount(<PassiveTreeOverlay />);
  for (let i = 0; i < 4; i++) {
    await overlay.settle();
    await panel.settle();
  }
  expect(askedTrees()).toEqual(['0_4', '1_0']);
  expect([drawn(overlay), drawn(panel)]).toEqual([['1_0'], []]);
  store.getState().setPobTreeOverlayOpen(false);
  overlay.unmount();
  panel.text();
  await panel.settle();
  expect(askedTrees()).toEqual(['0_4', '1_0', '0_4']);
  expect(drawn(panel)).toEqual(['0_4']);
});

it('loads the tree of a build chosen while another load runs, also when that load fails', async () => {
  let fail: (err: Error) => void = () => {};
  api.pobGetTreeGraph
    .mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }))
    .mockImplementation(async (version) => treeOf(version));
  store.setState({ pobActiveBuild: versioned('a', '0_4') });
  const view = mount(<PassiveTreeOverlay />);
  store.setState({ pobActiveBuild: versioned('b', '1_0') });
  await view.settle();
  expect(askedTrees()).toEqual(['0_4']);
  fail(new Error('Timed out.'));
  await view.settle();
  await view.settle();
  expect(askedTrees()).toEqual(['0_4', '1_0']);
  expect(drawn(view)).toEqual(['1_0']);
});

it('asks once for a tree version that is unknown or fails to load, until the runtime changes', async () => {
  store.setState({ pobActiveBuild: versioned('a', '9_9') });
  api.pobGetTreeGraph.mockImplementation(async (version) => treeOf(version));
  const view = mount(<PassiveTreeOverlay />);
  for (let i = 0; i < 3; i++) await view.settle();
  expect(askedTrees()).toEqual(['9_9']);
  expect(drawn(view)).toEqual(['1_0']);

  // What a new runtime does to the store.
  api.pobGetTreeGraph.mockRejectedValue(new Error('No tree.'));
  store.setState({ pobTreeGraph: null, pobTreeError: null });
  for (let i = 0; i < 3; i++) await view.settle();
  expect(askedTrees()).toEqual(['9_9', '9_9']);
  expect(view.text()).toContain('No tree.');
});

it('keeps both config toggles made before the first recalculation returns', () => {
  show(blank);
  api.pobSaveBuild.mockReturnValue(new Promise(() => {}));
  const view = mount(<PobPanel />);
  view.click('Skills & Config (0)');
  const toggles = view.all().filter((n) => n.type === 'input' && n.props.type === 'checkbox');
  // Both handlers come from the same render, as with two quick clicks.
  for (const toggle of toggles.slice(0, 2)) {
    (toggle.props.onChange as (e: unknown) => void)({ target: { checked: true } });
  }
  expect(api.pobSaveBuild.mock.calls[1][0].config.entries).toEqual({
    usePowerCharges: true, useFrenzyCharges: true,
  });
});

it('keeps an equipped item when the config changes before the equip answers', async () => {
  const item = { id: 1, name: 'Lid', baseType: 'Iron Cap', rarity: 'RARE', rawText: 'Rarity: RARE\nLid\nIron Cap' };
  show(blank);
  let answer: (res: unknown) => void = () => {};
  api.pobEquipItem.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  api.pobSaveBuild.mockImplementation(async (doc) => ({ doc, summary: null, builds: [] }));
  const view = mount(<PobPanel />);
  view.click('Skills & Config (0)');
  void store.getState().pobEquipItem({ buildId: 'a', slot: 'Helmet', rawOrPobItemText: item.rawText });
  view.change('Enemy boss type', { value: 'Uber' });
  view.click('Snapshots & Notes');
  view.change('Build notes', { value: 'for A' });
  view.blur('Build notes');
  answer({ doc: { ...blank, items: [item] }, summary: null, builds: [], summaryPending: true });
  await view.settle();
  expect(api.pobSaveBuild).toHaveBeenLastCalledWith(
    expect.objectContaining({ items: [item], notes: 'for A', config: expect.objectContaining({ enemyIsBoss: 'Uber' }) }),
    { recalculate: false },
  );
});

it('keeps a gem name typed during a save, and gives a name back only when nothing was saved', async () => {
  show(blank);
  let finish: (res: unknown) => void = () => {};
  api.pobSaveBuild.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const view = mount(<PobPanel />);
  view.click('Skills & Config (0)');
  const typed = () => view.get('Skill gem name').props.value;
  const add = (name: string) => {
    view.change('Skill gem name', { value: name });
    view.click('Add Skill');
  };
  add('Spark');
  view.change('Skill gem name', { value: 'Frostbolt' });
  await view.settle();
  finish({ doc: api.pobSaveBuild.mock.calls[0][0], summary: null, builds: [] });
  await view.settle();
  expect(typed()).toBe('Frostbolt');
  expect(store.getState().pobActiveBuild?.skillGroups.map((g) => g.label)).toEqual(['Spark']);

  api.pobSaveBuild.mockRejectedValueOnce(new Error('disk full'));
  add('Arc');
  await view.settle();
  expect(typed()).toBe('Arc');

  api.pobSaveBuild.mockImplementationOnce(async (doc) => ({ doc, summary: null, builds: [], warnings: ['Deferred'] }));
  view.click('Add Skill');
  await view.settle();
  expect(typed()).toBe('');
});

it('shows no stray 0 for an item with quality 0', () => {
  const rawText = 'Rarity: RARE\nLid\nIron Cap\nItem Level: 80\nQuality: 0\nImplicits: 0\n+50 to maximum Life';
  const item = { id: 1, name: 'Lid', baseType: 'Iron Cap', rarity: 'RARE', rawText };
  show({ ...blank, items: [item as never], itemSets: [{ ...blank.itemSets[0], slots: { Helmet: 1 } }] });
  const text = mount(<PobPanel />).text();
  expect(text).toContain('iLvl 80');
  expect(text).not.toContain('iLvl 800');
});

it.each([['Alt+T', ' (Alt+T)'], ['', '']])('names the tree overlay hotkey "%s"', (pobTreeOverlay, shown) => {
  show(blank);
  const { settings } = store.getState();
  store.setState({ settings: { ...settings, hotkeys: { ...settings.hotkeys, pobTreeOverlay } } });
  const button = `Launch full-viewport translucent Passive Tree Overlay${shown}`;
  expect(mount(<PobPanel />).query(button)).toBeDefined();
});

it('saves level and ascendancy once, on commit', () => {
  show(blank);
  api.pobUpdatePassives.mockResolvedValue({ doc: blank, summary: null, builds: [], summaryPending: true });
  const view = mount(<PobPanel />);
  view.click('Snapshots & Notes');
  view.change('Character level', { value: '' });
  expect(view.get('Character level').props.value).toBe('');
  view.blur('Character level');
  expect(view.get('Character level').props.value).toBe('50');
  view.change('Character level', { value: '120.4' });
  expect(api.pobUpdatePassives).not.toHaveBeenCalled();
  view.blur('Character level');
  expect(api.pobUpdatePassives).toHaveBeenLastCalledWith({ buildId: 'a', level: 100 });
  view.change('Ascendancy', { value: 'Deadeye' });
  expect(api.pobUpdatePassives).toHaveBeenCalledTimes(1);
  view.blur('Ascendancy');
  expect(api.pobUpdatePassives).toHaveBeenLastCalledWith({ buildId: 'a', ascendancyName: 'Deadeye' });
});

it('saves notes once, also when the panel closes while the user is typing', () => {
  show(blank);
  api.pobSaveBuild.mockReturnValue(new Promise(() => {}));
  const open = () => {
    const view = mount(<PobPanel />);
    view.click('Snapshots & Notes');
    return view;
  };
  const view = open();
  view.change('Build notes', { value: 'one' });
  expect(api.pobSaveBuild).not.toHaveBeenCalled();
  view.blur('Build notes');
  view.unmount();
  expect(api.pobSaveBuild.mock.calls.map(([doc]) => doc.notes)).toEqual(['one']);

  const again = open();
  again.change('Build notes', { value: 'two' });
  again.unmount();
  expect(api.pobSaveBuild.mock.calls.map(([doc]) => doc.notes)).toEqual(['one', 'two']);
  expect(api.pobSaveBuild).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'a' }), { recalculate: false });
});

it.each([
  ['saves typed notes to their own build when another becomes active', { doc: { ...blank, level: 51 } }, 1],
  ['drops typed notes when their build was deleted', null, 0],
])('%s', async (_title, stored, saves) => {
  show(blank);
  api.pobGetBuild.mockResolvedValue(stored);
  api.pobSaveBuild.mockReturnValue(new Promise(() => {}));
  const view = mount(<PobPanel />);
  view.click('Snapshots & Notes');
  view.change('Build notes', { value: 'for A' });
  show({ ...blank, id: 'b', notes: 'B notes' });
  await view.settle();
  expect(view.get('Build notes').props.value).toBe('B notes');
  view.blur('Build notes');
  view.unmount();
  await view.settle();
  expect(api.pobGetBuild).toHaveBeenCalledExactlyOnceWith('a');
  expect(api.pobSaveBuild).toHaveBeenCalledTimes(saves);
  if (saves) expect(api.pobSaveBuild.mock.calls[0][0]).toMatchObject({ id: 'a', level: 51, notes: 'for A' });
  expect(store.getState().pobActiveBuild).toMatchObject({ id: 'b', notes: 'B notes' });
});

it('keeps pasted item text and the new build form when the action fails', async () => {
  show(blank);
  api.pobEquipItem.mockRejectedValue(new Error('Not an item'));
  api.pobCreateBuild.mockRejectedValue(new Error('disk full'));
  const view = mount(<PobPanel />);
  view.click('Paste item text into Helmet');
  view.change('Copied item text', { value: 'broken' });
  view.click('Equip & Recalculate');
  await view.settle();
  expect(view.get('Copied item text').props.value).toBe('broken');
  view.click('New');
  view.change('New build name', { value: 'My build' });
  view.click('Create Build');
  await view.settle();
  expect(view.get('New build name').props.value).toBe('My build');
});

it('reports failed snapshot actions', async () => {
  show(blank);
  api.pobListSnapshots.mockResolvedValue([{ id: 's', buildId: 'a', label: 'Act 1', level: 5 }]);
  const view = mount(<PobPanel />);
  view.click('Snapshots & Notes');
  await view.settle();
  for (const [name, call] of [
    ['Snapshot', api.pobSaveSnapshot],
    ['Restore', api.pobRestoreSnapshot],
    ['Delete snapshot Act 1', api.pobDeleteSnapshot],
  ] as const) {
    call.mockRejectedValueOnce(new Error(`Error invoking remote method 'pob:x': Error: ${name} failed`));
    api.pobSaveSnapshot.mockResolvedValue({ id: 'backup', buildId: 'a', label: 'Backup', level: 5 });
    view.click(name);
    await view.settle();
    expect(toast()).toBe(`${name} failed`);
  }
});

it('ignores a snapshot list that arrives after switching builds', async () => {
  show(blank);
  let finish: (rows: unknown[]) => void = () => {};
  api.pobListSnapshots.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const view = mount(<PobPanel />);
  view.click('Snapshots & Notes');
  show({ ...blank, id: 'b' });
  await view.settle();
  finish([{ id: 's', buildId: 'a', label: 'Old build', level: 5 }]);
  await view.settle();
  expect(view.text()).not.toContain('Old build');
});

it('keeps the passive nodes HUD hidden after the overlay was open', () => {
  show(staged);
  const view = mount(<NextPassiveNodesHud />);
  view.click('Hide Next Passive Nodes HUD');
  view.unmount();
  expect(mount(<NextPassiveNodesHud />).query('Hide Next Passive Nodes HUD')).toBeUndefined();
});

it('keeps the mouse on the HUD when the cursor jumps there from the upgrade card', () => {
  show(staged);
  store.setState({
    overlayStatus: { ...store.getState().overlayStatus, mode: 'hud-passthrough' },
    pobItemDelta: {
      buildId: 'a', buildName: 'A', itemName: 'Lid', itemBaseType: 'Iron Cap', itemRarity: 'Rare', bestSlot: 'Helmet',
      comparisons: [{ slot: 'Helmet', delta: { unmetRequirements: [] } }],
    } as never,
  });
  const at = (top: number) => ({ div: { getBoundingClientRect: () => ({ left: 0, right: 300, top, bottom: top + 100, width: 300, height: 100 }) } });
  mount(<NextPassiveNodesHud />, at(300));
  mount(<ItemUpgradeDeltaCard />, at(0));
  const move = (clientY: number) => {
    for (const [type, listener] of vi.mocked(window.addEventListener).mock.calls) {
      if (type === 'mousemove') (listener as (ev: unknown) => void)({ clientX: 10, clientY });
    }
    return api.setOverlayMousePassthrough.mock.lastCall?.[0];
  };
  expect(move(50)).toBe(false);
  expect(move(350)).toBe(false);
  expect(move(200)).toBe(true);
});

it.each([
  ['disk full', () => Promise.reject(new Error('disk full'))],
  ['Calculation deferred', async () => ({ doc: blank, summary: null, builds: [], warnings: ['Calculation deferred'] })],
  ['Cleared Helmet', async () => ({ doc: blank, summary: null, builds: [] })],
])('shows "%s" after clearing a slot', async (message, save) => {
  const item = { id: 1, name: 'Lid', baseType: 'Iron Cap', rarity: 'RARE', rawText: 'Rarity: RARE\nLid\nIron Cap' };
  show({ ...blank, items: [item as never], itemSets: [{ ...blank.itemSets[0], slots: { Helmet: 1 } }] });
  api.pobSaveBuild.mockImplementation(save);
  const view = mount(<PobPanel />);
  view.click('Clear Helmet');
  await view.settle();
  expect(toast()).toBe(message);
});

it('reports a failed Mark allocated in the HUD', async () => {
  show(staged);
  api.pobUpdatePassives.mockRejectedValue(new Error('disk full'));
  const view = mount(<NextPassiveNodesHud />);
  view.click('Mark node allocated in active PoB build');
  await view.settle();
  expect(toast()).toBe('disk full');
});

it.each([[1, 1], [2, 2], [3, 2]])('keeps the main skill when group %i is removed', (removed, main) => {
  const skillGroups = ['A', 'B', 'C'].map((label) => ({
    label, slot: '', enabled: true, includeInFullDps: true, mainActiveSkill: 1, gems: [],
  }));
  show({ ...blank, skillGroups, mainSocketGroup: 2 });
  api.pobSaveBuild.mockReturnValue(new Promise(() => {}));
  const view = mount(<PobPanel />);
  view.click('Skills & Config (3)');
  view.click(`Remove skill group ${removed}`);
  expect(api.pobSaveBuild.mock.calls[0][0].mainSocketGroup).toBe(main);
});

it('saves the current build before restoring a snapshot, and restores nothing if that fails', async () => {
  show(blank);
  api.pobListSnapshots.mockResolvedValue([{ id: 's', buildId: 'a', label: 'Act 1', level: 5 }]);
  const view = mount(<PobPanel />);
  view.click('Snapshots & Notes');
  await view.settle();
  api.pobSaveSnapshot.mockRejectedValueOnce(new Error('disk full'));
  view.click('Restore');
  await view.settle();
  expect(toast()).toBe('disk full');
  expect(api.pobRestoreSnapshot).not.toHaveBeenCalled();

  api.pobSaveSnapshot.mockResolvedValueOnce({ id: 'n', buildId: 'a', label: 'Before restoring Act 1', level: 50 });
  view.click('Restore');
  expect(view.get('Restore').props.disabled).toBe(true);
  await view.settle();
  expect(api.pobSaveSnapshot).toHaveBeenLastCalledWith('a', 'Before restoring Act 1');
  expect(api.pobRestoreSnapshot).toHaveBeenCalledExactlyOnceWith('a', 's');
  expect(view.query('Delete snapshot Before restoring Act 1')).toBeDefined();
  expect(view.get('Restore').props.disabled).toBe(false);
});

it('deletes a build only after a confirmation that names it', () => {
  const trash = 'Delete active build and remove its synced .build files';
  show(blank);
  api.pobDeleteBuild.mockReturnValue(new Promise(() => {}));
  const view = mount(<PobPanel />);
  const confirm = () => view.query('Delete build');
  const leaveTo = (inside: boolean) => {
    const group = view.all().find((n) => n.props['aria-label'] === 'Confirm build deletion')!;
    (group.props.onBlur as (e: unknown) => void)({ currentTarget: { contains: () => inside }, relatedTarget: null });
  };
  view.click(trash);
  expect(view.text()).toContain('Delete "Target"?');
  leaveTo(true);
  expect(confirm()).toBeDefined();
  leaveTo(false);
  expect(confirm()).toBeUndefined();

  view.click(trash);
  view.click('Passives (0)');
  expect(confirm()).toBeUndefined();

  view.click(trash);
  show({ ...blank, id: 'b', name: 'Other' });
  expect(confirm()).toBeUndefined();
  show(blank);
  expect(confirm()).toBeUndefined();

  view.click(trash);
  store.setState({ pobBusy: true });
  expect(view.get(trash).props.disabled).toBe(true);
  expect(confirm()!.props.disabled).toBe(true);
  store.setState({ pobBusy: false });
  expect(api.pobDeleteBuild).not.toHaveBeenCalled();
  view.click('Delete build');
  expect(api.pobDeleteBuild).toHaveBeenCalledExactlyOnceWith('a');
  expect(confirm()).toBeUndefined();
});
