import React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import {
  compileItemSearchRegex,
  createDefaultPluginRegistry,
  parsePoE2Item,
  POE2_SAMPLE_ITEMS,
  type AppSettings,
  type ParsedItem,
} from '@poetoolkit/core';
import { mount, unmountAll } from '../testing/mount.js';
import { useToolkitStore as store } from '../store/useToolkitStore.js';
import { getRendererPlugin } from '../plugins/index.js';
import { ItemLookupPanel } from './ItemLookupPanel.js';
import { PriceCheckPanel } from './PriceCheckPanel.js';
import { RegexBuilderPanel } from './RegexBuilderPanel.js';
import { SettingsPanel } from './SettingsPanel.js';
import { StashRailCalibrator } from './StashRailOverlay.js';
import { TownVendorPresetBar } from './TownVendorPresetBar.js';

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...(await import('../testing/mount.js')).hooks,
}));
vi.mock('../store/useToolkitStore.js', async (importOriginal) => {
  const { useToolkitStore } = await importOriginal<typeof import('../store/useToolkitStore.js')>();
  const select = (selector = (state: ReturnType<typeof useToolkitStore.getState>) => state) =>
    selector(useToolkitStore.getState());
  return { useToolkitStore: Object.assign(select, useToolkitStore) };
});

const api = {
  updateSettings: vi.fn(),
  updateStashSearchConfig: vi.fn(),
  saveRegexPreset: vi.fn(),
  updateRegexPreset: vi.fn(),
  sendRegexToGame: vi.fn(),
  setOverlayMousePassthrough: vi.fn(),
  searchTrade2: vi.fn(),
  parseItemText: vi.fn(),
  searchCodex: vi.fn(),
  fetchWikiSummary: vi.fn(),
  openExternalUrl: vi.fn(),
  saveUiDraft: vi.fn(),
  pobGetBuildPlannerDir: vi.fn(),
};

beforeAll(() => vi.stubGlobal('React', React));
beforeEach(() => {
  vi.resetAllMocks();
  api.openExternalUrl.mockResolvedValue({ ok: true });
  api.searchCodex.mockResolvedValue([]);
  vi.stubGlobal('window', { poetoolkit: api, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', { getElementById: () => null });
  store.setState({ plugins: createDefaultPluginRegistry().listSnapshots() });
});
afterEach(() => {
  unmountAll();
  store.setState(store.getInitialState(), true);
});
afterAll(() => vi.unstubAllGlobals());

const settings = () => store.getState().settings;
const toast = () => store.getState().toast?.message;
const setPluginConfig = (id: string, patch: Record<string, unknown>) =>
  store.setState((s) => ({
    plugins: s.plugins.map((p) => (p.manifest.id === id ? { ...p, config: { ...p.config, ...patch } } : p)),
  }));

// ---- Settings ----

it('saves the Client.txt path once, on commit', () => {
  api.updateSettings.mockReturnValue(new Promise(() => {}));
  const view = mount(<SettingsPanel />);
  view.change('Client.txt path', { value: 'C:\\Games' });
  view.change('Client.txt path', { value: 'C:\\Games\\Client.txt' });
  expect(api.updateSettings).not.toHaveBeenCalled();
  expect(view.get('Client.txt path').props.value).toBe('C:\\Games\\Client.txt');
  view.blur('Client.txt path');
  expect(api.updateSettings).toHaveBeenCalledExactlyOnceWith({ clientLogPath: 'C:\\Games\\Client.txt' });
});

it('resets a cleared update repository and restores a rejected one', async () => {
  const defaultRepo = settings().updates.githubRepo;
  store.setState({ settings: { ...settings(), updates: { ...settings().updates, githubRepo: 'me/fork' } } });
  api.updateSettings.mockImplementation(async (patch: Partial<AppSettings>) => ({ ...settings(), ...patch }));
  const view = mount(<SettingsPanel />);
  view.change('Update repository', { value: '' });
  view.blur('Update repository');
  await view.settle();
  expect(settings().updates.githubRepo).toBe(defaultRepo);
  expect(view.get('Update repository').props.value).toBe(defaultRepo);

  api.updateSettings.mockRejectedValue(new Error('invalid'));
  view.change('Update repository', { value: 'ab' });
  view.blur('Update repository');
  await view.settle();
  expect(view.get('Update repository').props.value).toBe(defaultRepo);
  expect(toast()).toContain('Could not save the repository');
});

it('can set the overlay opacity to its lowest value, its default and 100%', () => {
  const { min, max, step } = mount(<SettingsPanel />).get('Overlay opacity').props as Record<string, number>;
  for (const value of [0.45, settings().overlayOpacity, 1]) {
    const steps = (value - min) / step;
    expect(value).toBeGreaterThanOrEqual(min);
    expect(value).toBeLessThanOrEqual(max);
    expect(steps).toBeCloseTo(Math.round(steps));
  }
});

it('waits for the second key while a modifier is held during hotkey recording', () => {
  const view = mount(<SettingsPanel />);
  view.click(settings().hotkeys.priceCheck);
  const listener = vi.mocked(window.addEventListener).mock.calls.find(([type]) => type === 'keydown')![1];
  const press = (key: string, code: string) =>
    (listener as (event: unknown) => void)({ key, code, preventDefault() {}, stopPropagation() {} });
  press('Control', 'ControlLeft');
  expect(toast()).toBeUndefined();
  press('d', 'KeyD');
  expect(toast()).toContain('Use Ctrl or Alt with another key');
});

it('lists every permission a plugin declares', () => {
  const text = mount(<SettingsPanel />).text();
  for (const { manifest } of store.getState().plugins) {
    for (const permission of manifest.permissions ?? []) expect(text).toContain(permission);
  }
});

it('keeps an auto-detected account when the regex settings field is left untouched', () => {
  const Tab = getRendererPlugin('regex-builder')!.SettingsTabComponent!;
  const snapshot = store.getState().plugins.find((p) => p.manifest.id === 'regex-builder')!;
  const view = mount(<Tab snapshot={snapshot as never} onUpdateConfig={vi.fn()} onResetConfig={vi.fn()} />);
  store.setState({
    settings: { ...settings(), stashSearch: { ...settings().stashSearch, accountName: 'Exile#1234' } },
  });
  expect(view.get('Public stash account').props.value).toBe('Exile#1234');
  view.blur('Public stash account');
  expect(api.updateStashSearchConfig).not.toHaveBeenCalled();
});

it('offers a PoB runtime of the active version when it comes from another repository', () => {
  api.pobGetBuildPlannerDir.mockReturnValue(new Promise(() => {}));
  const Tab = getRendererPlugin('pob')!.SettingsTabComponent!;
  const snapshot = store.getState().plugins.find((p) => p.manifest.id === 'pob')!;
  store.setState((s) => ({
    pobRuntimeStatus: {
      ...s.pobRuntimeStatus, activeVersion: '0.26.0', latestVersion: '0.26.0', updateStatus: 'update-available',
    },
  }));
  const view = mount(<Tab snapshot={snapshot as never} onUpdateConfig={vi.fn()} onResetConfig={vi.fn()} />);
  expect(view.text()).toContain('Install v0.26.0');
});

// ---- Price check ----

const [first, second] = POE2_SAMPLE_ITEMS.map((s) => ({ item: parsePoE2Item(s.clipboardText) }) as never);
/** Shows an item as if the Price Check hotkey had just captured it. */
const capture = (result: never) =>
  store.setState({ parsedItemResult: result, autoSearchItem: (result as { item: never }).item });
const listing = {
  id: '1', itemName: 'Listed', baseType: 'Bow', priceAmount: 7, priceCurrency: 'exalted', prefixes: [],
  suffixes: [{ text: '+30% to Fire Resistance' }], implicits: [], otherMods: [], properties: [],
  characterName: 'Seller', indexedIso: new Date(0).toISOString(), whisper: 'hi',
};

it('drops a Trade2 result that arrives after the item changed', async () => {
  let finish: (res: unknown) => void = () => {};
  api.searchTrade2.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  store.setState({ parsedItemResult: first });
  const view = mount(<PriceCheckPanel />);
  const search = view.all().find((n) => n.type === 'button' && /Search|Live/.test(String(n.children)))!;
  (search.props.onClick as () => void)();
  store.setState({ parsedItemResult: second });
  view.text();
  finish({ listings: [listing], total: 1 });
  await view.settle();
  expect(view.text()).not.toContain('7 exalted');
  expect(view.all().some((n) => n.type === 'button' && n.props.disabled === true && n === search)).toBe(false);
});

it.each([true, false])('reports a failed Trade2 search (automatic: %s)', async (compactOverlay) => {
  setPluginConfig('price-check', { autoSearchOnCapture: true });
  api.searchTrade2.mockRejectedValue(new Error('offline'));
  capture(first);
  const view = mount(<PriceCheckPanel compactOverlay={compactOverlay} />);
  if (!compactOverlay) {
    const search = view.all().find((n) => n.type === 'button' && /Search|Live/.test(String(n.children)))!;
    (search.props.onClick as () => void)();
  }
  await view.settle();
  expect(api.searchTrade2).toHaveBeenCalledTimes(1);
  expect(toast()).toBe('Trade2 search failed. Try again.');
});

it('opens listing details from a button that is separate from Whisper', async () => {
  setPluginConfig('price-check', { autoSearchOnCapture: true });
  api.searchTrade2.mockResolvedValue({ listings: [listing], total: 1 });
  capture(first);
  const view = mount(<PriceCheckPanel compactOverlay />);
  await view.settle();
  const toggle = () => view.all().find((n) => n.type === 'button' && 'aria-expanded' in n.props)!;
  expect(toggle().props['aria-expanded']).toBe(false);
  expect(JSON.stringify(toggle().children)).not.toContain('Whisper');
  (toggle().props.onClick as () => void)();
  expect(toggle().props['aria-expanded']).toBe(true);
  expect(view.text()).toContain('+30% to Fire Resistance');
});

it('searches automatically once per captured item, not each time the overlay opens', async () => {
  setPluginConfig('price-check', { autoSearchOnCapture: true });
  api.searchTrade2.mockResolvedValue({ listings: [], total: 0 });
  const open = async () => {
    const view = mount(<PriceCheckPanel compactOverlay />);
    await view.settle();
    view.unmount();
  };
  store.setState({ parsedItemResult: first });
  await open();
  expect(api.searchTrade2).not.toHaveBeenCalled();
  capture(second);
  await open();
  await open();
  expect(api.searchTrade2).toHaveBeenCalledTimes(1);
});

it('drops the listings of the previous league and keeps the chosen filters', async () => {
  setPluginConfig('price-check', { autoSearchOnCapture: true });
  api.searchTrade2.mockResolvedValue({ listings: [listing], total: 1 });
  capture(first);
  const view = mount(<PriceCheckPanel compactOverlay />);
  await view.settle();
  expect(view.text()).toContain('7 exalted');
  const checked = () =>
    view.all().filter((n) => n.type === 'input' && n.props.type === 'checkbox').map((n) => n.props.checked);
  const box = view.all().find((n) => n.type === 'input' && n.props.type === 'checkbox')!;
  (box.props.onChange as (e: unknown) => void)({ target: { checked: !box.props.checked } });
  const chosen = checked();
  expect(chosen[0]).toBe(!box.props.checked);

  const links = { tradeSearchUrl: 'hardcore' };
  api.updateSettings.mockImplementation(async (patch: Partial<AppSettings>) => ({ ...settings(), ...patch }));
  api.parseItemText.mockResolvedValue({ item: { ...(first as { item: object }).item }, links, matchedStatIds: {} });
  await store.getState().updateSettings({ league: 'Hardcore' });
  await view.settle();
  expect(view.text()).not.toContain('7 exalted');
  expect(checked()).toEqual(chosen);
  expect(api.searchTrade2).toHaveBeenCalledTimes(1);
  expect(store.getState().parsedItemResult).toMatchObject({ links });
});

it.each([
  [true, {}, 'No listings match'],
  [false, {}, 'No listings match'],
  [true, { error: 'HTTP 500' }, 'HTTP 500'],
  [false, { error: 'HTTP 500' }, 'HTTP 500'],
  [true, { requiresBrowserAuth: true }, 'Sign in once'],
  [false, { requiresBrowserAuth: true }, 'Login Required'],
])('explains a search without listings (compact: %s, %o)', async (compactOverlay, result, message) => {
  api.searchTrade2.mockResolvedValue({ listings: [], total: 0, ...result });
  store.setState({ parsedItemResult: first });
  const view = mount(<PriceCheckPanel compactOverlay={compactOverlay} />);
  expect(view.text()).not.toContain(message);
  const search = view.all().find((n) => n.type === 'button' && /Search|Live/.test(String(n.children)))!;
  (search.props.onClick as () => void)();
  await view.settle();
  expect(view.text()).toContain(message);
  expect(view.text().includes('No listings match')).toBe(message === 'No listings match');
});

it.each([[-15, -18], [-10, -12], [40, 34]])('includes a roll of %i in its default minimum', (value, min) => {
  const item = { ...(first as { item: ParsedItem }).item };
  item.mods = [{ ...item.mods[0], displayText: 'Roll', values: [{ value }] }];
  store.setState({ parsedItemResult: { item } as never });
  expect(mount(<PriceCheckPanel />).get('Minimum for Roll').props.value).toBe(min);
});

it.each([true, false])('shows the minimum DPS of a weapon search (compact: %s)', (compactOverlay) => {
  const item = { ...(first as { item: ParsedItem }).item, weapon: { totalDps: 100.5 } };
  store.setState({ parsedItemResult: { item } as never });
  const view = mount(<PriceCheckPanel compactOverlay={compactOverlay} />);
  expect(view.text()).toContain('DPS ≥ 85');
  const base = view.all().find((n) => n.type === 'input' && n.props.type === 'checkbox')!;
  (base.props.onChange as (e: unknown) => void)({ target: { checked: false } });
  expect(view.text()).not.toContain('DPS ≥');
  store.setState({ parsedItemResult: { item: { ...item, weapon: undefined } } as never });
  expect(view.text()).not.toContain('DPS ≥');
});

// ---- Stash rail ----

it('marks stash rows Public with the keyboard, using one tab stop', async () => {
  api.updateStashSearchConfig.mockResolvedValue(settings());
  const view = mount(<StashRailCalibrator />);
  const rows = () => view.all().filter((n) => n.props.role === 'checkbox');
  const tabStops = () => rows().flatMap((n, i) => (n.props.tabIndex === 0 ? [i] : []));
  const press = (row: number, key: string) => {
    const preventDefault = vi.fn();
    const children = rows().map((n) => ({ focus: n.props.onFocus }));
    (rows()[row].props.onKeyDown as (e: unknown) => void)({
      key, preventDefault, currentTarget: { parentElement: { children } },
    });
    return preventDefault.mock.calls.length > 0;
  };
  expect(tabStops()).toEqual([0]);
  expect(press(0, 'ArrowUp')).toBe(true);
  expect(press(0, 'ArrowDown')).toBe(true);
  expect(tabStops()).toEqual([1]);
  expect(press(1, 'Tab')).toBe(false);
  expect(press(1, ' ')).toBe(true);
  press(2, ' ');
  press(2, ' ');
  expect(rows().slice(0, 3).map((n) => n.props['aria-checked'])).toEqual([false, true, false]);
  view.click('Save Alignment');
  expect(api.updateStashSearchConfig.mock.calls[0][0].publicRowIndices).toEqual([1]);
  await view.settle();
});

// ---- Regex presets ----

const filters = {
  baseItems: ['Any Boots'], selectedStats: [], customIncludes: [], customExcludes: [], includeMode: 'and' as const,
};
const compiled = compileItemSearchRegex(filters).regex;
const preset = { ...filters, id: 'p', name: 'Boots', category: 'custom', target: 'both', pinned: false, createdAtMs: 1 };

it.each([
  ['hand-edited', 'my own regex', 'my own regex'],
  ['generated', compiled, null],
])('loads the saved regex of a %s preset', (_kind, regex, manualRegex) => {
  store.setState({ settings: { ...settings(), savedRegexPresets: [{ ...preset, regex } as never] } });
  const view = mount(<RegexBuilderPanel />);
  view.click("Edit this preset's base item & stats");
  expect(store.getState().regexDraft.manualRegex).toBe(manualRegex);
  expect(view.get('Stash search expression').props.value).toBe(regex);
});

it('keeps a typed stash tab order when an unrelated settings reply arrives', () => {
  store.getState().updateRegexDraft({ target: 'stash' });
  const view = mount(<RegexBuilderPanel />);
  view.click('Setup');
  const reply = (tabOrder: string[]) => store.setState({
    settings: structuredClone({ ...settings(), stashSearch: { ...settings().stashSearch, tabOrder } }),
  });
  view.change('Stash tab order', { value: 'Cur, Gem' });
  reply(settings().stashSearch.tabOrder);
  expect(view.get('Stash tab order').props.value).toBe('Cur, Gem');
  reply(['Maps', 'Gear']);
  expect(view.get('Stash tab order').props.value).toBe('Maps, Gear');
});

it('limits preset names and reports a rejected save', async () => {
  store.setState((s) => ({
    regexDraft: { ...s.regexDraft, customIncludes: ['x'.repeat(80)], presetName: '' },
  }));
  api.saveRegexPreset.mockRejectedValue(new Error('invalid'));
  const view = mount(<RegexBuilderPanel />);
  expect(view.get('Preset name').props.maxLength).toBe(60);
  view.click('Save');
  await view.settle();
  expect(api.saveRegexPreset.mock.calls[0][0].name.length).toBeLessThanOrEqual(60);
  expect(toast()).toContain('Could not save the preset');
});

const alpha = { ...preset, id: 'a', name: 'Alpha', target: 'vendor', regex: 'alpha' };
const bravo = { ...preset, id: 'b', name: 'Bravo', target: 'stash', regex: 'bravo' };

it.each(['town bar', 'preset list'])('stops editing a preset when another is loaded from the %s', async (from) => {
  api.sendRegexToGame.mockResolvedValue({ ok: true });
  api.saveRegexPreset.mockResolvedValue(settings());
  store.setState({
    currentZone: 'Clearfell Encampment',
    settings: { ...settings(), savedRegexPresets: [alpha, bravo] as never },
  });
  const view = mount(<RegexBuilderPanel />);
  view.click("Edit this preset's base item & stats");
  expect(store.getState().regexDraft).toMatchObject({ editingPresetId: 'a', presetTarget: 'vendor' });
  if (from === 'town bar') mount(<TownVendorPresetBar />).click('Bravo');
  else view.click('Bravostashbravo');
  await view.settle();
  expect(store.getState().regexDraft).toMatchObject({
    manualRegex: 'bravo', editingPresetId: null, presetName: '', presetTarget: 'stash',
  });
  view.click('Save');
  expect(api.updateRegexPreset).not.toHaveBeenCalled();
  expect(api.saveRegexPreset.mock.calls[0][0]).toMatchObject({ regex: 'bravo', target: 'stash' });
  expect(api.saveRegexPreset.mock.calls[0][0].name).not.toBe('Alpha');
});

it('keeps the town bar hidden in the same zone after the overlay was open', () => {
  store.setState({ currentZone: 'Clearfell Encampment' });
  const view = mount(<TownVendorPresetBar />);
  view.click('Hide bar in this hub');
  view.unmount();
  expect(mount(<TownVendorPresetBar />).query('Hide bar in this hub')).toBeUndefined();
});

it.each([
  ['vendor', 'stash', 'Stash'],
  ['stash', 'vendor', 'Vendor'],
  ['vendor', 'both', 'Vendor'],
  ['stash', 'both', 'Stash'],
] as const)('names where the search went (builder on %s, preset for %s)', async (target, presetFor, shown) => {
  api.sendRegexToGame.mockResolvedValue({ ok: true });
  store.setState((s) => ({
    regexDraft: { ...s.regexDraft, target },
    settings: { ...s.settings, savedRegexPresets: [{ ...bravo, target: presetFor }] as never },
  }));
  const view = mount(<RegexBuilderPanel />);
  view.click('1-click apply & highlight in open PoE 2 Vendor / Stash');
  await view.settle();
  expect(toast()).toBe(`Highlighted "Bravo" in PoE 2 ${shown}!`);
});

// ---- Wiki ----

const entry = {
  id: 'e', name: 'Beira', category: 'Boss', subtitle: 'Act 1', summary: 'Ice boss', guideSteps: ['Bring cold resistance'],
  links: { poe2WikiUrl: '', poe2dbUrl: '', maxrollSearchUrl: '' },
};

it('lets the user close a walkthrough that the search opened', async () => {
  setPluginConfig('item-lookup', { enableLiveWikiSearch: false });
  api.searchCodex.mockResolvedValue([entry]);
  store.setState((s) => ({ wikiSearchDraft: { ...s.wikiSearchDraft, query: 'beira' } }));
  const view = mount(<ItemLookupPanel />);
  await view.settle();
  expect(view.text()).toContain('Bring cold resistance');
  view.click('Hide Walkthrough / Tips');
  expect(view.text()).not.toContain('Bring cold resistance');
  view.click('Show Walkthrough & Tips');
  expect(view.text()).toContain('Bring cold resistance');
  view.click('Hide Walkthrough / Tips');
  view.change('Search the wiki', { value: 'beira ' });
  expect(view.text()).toContain('Bring cold resistance');
});

it.each([
  ['poe2wiki', 'PoE2 Wiki', 'poe2wiki.net'],
  ['poe2db', 'PoE2DB', 'poe2db.tw'],
  ['maxroll', 'Maxroll', 'maxroll.gg'],
  ['mobalytics', 'Mobalytics', 'mobalytics.gg'],
])('names the site that Enter opens (%s)', (preferredGuideHub, name, host) => {
  setPluginConfig('item-lookup', { preferredGuideHub });
  store.setState((s) => ({ wikiSearchDraft: { ...s.wikiSearchDraft, query: 'beira' } }));
  const input = mount(<ItemLookupPanel />).get('Search the wiki');
  expect(input.props.placeholder).toContain(`(Enter -> ${name})`);
  (input.props.onKeyDown as (e: unknown) => void)({ key: 'Enter' });
  expect(api.openExternalUrl.mock.calls[0][0]).toContain(host);
});

it('opens the selected article when its summary is missing', async () => {
  api.searchCodex.mockResolvedValue([entry]);
  api.fetchWikiSummary.mockResolvedValue(null);
  const view = mount(<ItemLookupPanel />);
  await view.settle();
  view.click('Wiki Intro');
  await view.settle();
  expect(api.openExternalUrl.mock.calls[0][0]).toContain('Beira');
});

it('offers no inline summaries when they are turned off', async () => {
  setPluginConfig('item-lookup', { showInlineQuickRead: false });
  api.searchCodex.mockResolvedValue([entry]);
  store.setState((s) => ({
    wikiSearchDraft: {
      ...s.wikiSearchDraft, query: 'beira',
      wikiHits: [{ pageId: 1, title: 'Beira', snippet: '', wikiUrl: '', poe2dbSearchUrl: '', maxrollSearchUrl: '' } as never],
    },
  }));
  const view = mount(<ItemLookupPanel />);
  await view.settle();
  expect(view.text()).not.toContain('Quick Read');
  expect(view.text()).not.toContain('Wiki Intro');
});
