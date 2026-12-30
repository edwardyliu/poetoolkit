/**
 * Renderer state: the Zustand store that mirrors Main over IPC and the actions React components
 * call. Plugin components consume it through `useToolkitStore` selectors.
 *
 * @module
 */
import { create } from 'zustand';
import {
  applyPobPassiveTreeEdit,
  DEFAULT_APP_SETTINGS,
  POE2_SAMPLE_ITEMS,
  POB_PLUGIN,
  POETOOLKIT_VERSION,
  REGEX_SEARCH_PLUGIN,
  selectPluginConfig,
  type AppSettings,
  type CodexCategory,
  type EconomySnapshot,
  type OverlayPanelId,
  type PanelLayoutConfig,
  type ParsedItem,
  type PluginRuntimeSnapshot,
  type PobBuildDocument,
  type PobCalculationSummary,
  type PobItemDeltaResult,
  type PobPassiveTreeEdit,
  type PobRuntimeStatus,
  type PobSavedBuildMeta,
  type PobTreeGraph,
  type RateLimitSnapshot,
  type RegexCategory,
  type RegexTargetMode,
  type SelectedStatRule,
  type StashRailCalibration,
  type StashSearchConfig,
  type StashSyncSnapshot,
  type ToolModuleId,
  type UpdateState,
  type WikiArticleSummary,
  type WikiSearchHit,
  WIKI_LOOKUP_PLUGIN,
} from '@poetoolkit/core';
import type {
  GameLogEvent,
  InstalledBrowser,
  LeagueDetectionResult,
  LocalDatabaseStats,
  OverlayMode,
  OverlayStatus,
} from '@poetoolkit/native-os';
import type {
  AnchorPoint,
  CharacterLevelState,
  ParsedItemResponse,
  PobBuildMutationResult,
  PobCreateBuildRequest,
  PobEquipItemRequest,
  PobImportBuildRequest,
  PobSyncToBuildPlannerRequest,
  PobSyncToBuildPlannerResult,
  PobUpdatePassivesRequest,
} from '../../../main/ipc-contract.js';
import { logUiAction, setRendererDebugLogging } from '../lib/debug-log.js';
import { errorMessage } from '../lib/utils.js';
import { beginPobAction, endPobAction, pobTreeGraphFor, wantedPobTreeVersion } from './pob-state.js';

/** A transient notification shown in HUD and Companion modes. */
export interface ToastNotice {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'warn';
}

/** In-progress regex builder state, debounced to SQLite (`ui_draft:regexDraft`) so it survives restarts. */
export interface RegexDraftState {
  target: 'stash' | 'vendor';
  category: RegexCategory;
  baseItems: string[];
  selectedStats: SelectedStatRule[];
  baseQuery: string;
  statQuery: string;
  customIncludes: string[];
  customExcludes: string[];
  includeMode: 'or' | 'and';
  manualRegex: string | null;
  presetName: string;
  presetTarget: RegexTargetMode;
  editingPresetId: string | null;
}

/** In-progress wiki search state, debounced to SQLite (`ui_draft:wikiSearchDraft`). */
export interface WikiSearchDraftState {
  query: string;
  category: CodexCategory | 'All';
  expandedId: string | null;
  wikiHits: WikiSearchHit[];
  activeSummary: WikiArticleSummary | null;
}

const INITIAL_REGEX_DRAFT: RegexDraftState = {
  target: 'vendor',
  category: 'vendor-stash',
  baseItems: [],
  selectedStats: [],
  baseQuery: '',
  statQuery: '',
  customIncludes: [],
  customExcludes: [],
  includeMode: 'and',
  manualRegex: null,
  presetName: '',
  presetTarget: 'both',
  editingPresetId: null,
};

const INITIAL_WIKI_SEARCH_DRAFT: WikiSearchDraftState = {
  query: '',
  category: 'All',
  expandedId: null,
  wikiHits: [],
  activeSummary: null,
};

const INITIAL_UPDATE_STATE: UpdateState = {
  status: 'idle',
  currentVersion: POETOOLKIT_VERSION,
  githubRepo: DEFAULT_APP_SETTINGS.updates.githubRepo,
};

const INITIAL_POB_RUNTIME_STATUS: PobRuntimeStatus = {
  ready: false,
  activeVersion: null,
  activeTreeVersion: null,
  activeIsBundled: false,
  workerState: 'stopped',
  updateStatus: 'idle',
  installedVersions: [],
};

function mergePersistedRegexDraft(raw: Record<string, unknown> | null | undefined): RegexDraftState {
  if (!raw || typeof raw !== 'object') return { ...INITIAL_REGEX_DRAFT };
  return {
    target: raw.target === 'stash' ? 'stash' : 'vendor',
    category:
      raw.category === 'waystones' || raw.category === 'tablets' ? raw.category : 'vendor-stash',
    baseItems: Array.isArray(raw.baseItems)
      ? raw.baseItems.filter((x): x is string => typeof x === 'string')
      : [],
    selectedStats: Array.isArray(raw.selectedStats)
      ? (raw.selectedStats as SelectedStatRule[]).filter(
          (x) => x && typeof x.statId === 'string' && (x.intent === 'include' || x.intent === 'exclude'),
        )
      : [],
    baseQuery: typeof raw.baseQuery === 'string' ? raw.baseQuery : '',
    statQuery: typeof raw.statQuery === 'string' ? raw.statQuery : '',
    customIncludes: Array.isArray(raw.customIncludes)
      ? raw.customIncludes.filter((x): x is string => typeof x === 'string')
      : [],
    customExcludes: Array.isArray(raw.customExcludes)
      ? raw.customExcludes.filter((x): x is string => typeof x === 'string')
      : [],
    includeMode: raw.includeMode === 'or' ? 'or' : 'and',
    manualRegex: typeof raw.manualRegex === 'string' ? raw.manualRegex : null,
    presetName: typeof raw.presetName === 'string' ? raw.presetName : '',
    presetTarget:
      raw.presetTarget === 'vendor' || raw.presetTarget === 'stash' || raw.presetTarget === 'both'
        ? raw.presetTarget
        : 'both',
    editingPresetId: null,
  };
}

function mergePersistedWikiDraft(
  raw: Record<string, unknown> | null | undefined,
): WikiSearchDraftState {
  if (!raw || typeof raw !== 'object') return { ...INITIAL_WIKI_SEARCH_DRAFT };
  return {
    query: typeof raw.query === 'string' ? raw.query : '',
    category: typeof raw.category === 'string' ? (raw.category as CodexCategory | 'All') : 'All',
    expandedId: typeof raw.expandedId === 'string' ? raw.expandedId : null,
    wikiHits: Array.isArray(raw.wikiHits) ? (raw.wikiHits as WikiSearchHit[]) : [],
    activeSummary:
      raw.activeSummary && typeof raw.activeSummary === 'object'
        ? (raw.activeSummary as WikiArticleSummary)
        : null,
  };
}

/** Starts an empty (or missing) regex draft on the plugin's configured default target. */
function seedRegexDraft(draft: RegexDraftState, defaultTarget: RegexDraftState['target']): RegexDraftState {
  const isEmpty =
    draft.manualRegex === null &&
    [draft.baseItems, draft.selectedStats, draft.customIncludes, draft.customExcludes].every((v) => v.length === 0);
  return isEmpty ? { ...draft, target: defaultTarget } : draft;
}

/** Starts a wiki draft without a search on the plugin's configured default category. */
function seedWikiDraft(
  draft: WikiSearchDraftState,
  defaultCategory: WikiSearchDraftState['category'],
): WikiSearchDraftState {
  return draft.query.trim() ? draft : { ...draft, category: defaultCategory };
}

/**
 * Shape of the renderer's single Zustand store: state hydrated from Main over IPC plus the
 * actions components call. Plugin components read it with selectors, e.g.
 * `useToolkitStore((s) => s.currentZone)`.
 */
export interface ToolkitState {
  initialized: boolean;
  appVersion: string;
  /** Module shown in Companion mode and in the interactive overlay. */
  activeTab: ToolModuleId;
  anchorPoint: AnchorPoint | null;
  /** Validated host settings. */
  settings: AppSettings;
  /** Live snapshots of every plugin (kept current by `event:pluginsChanged`). */
  plugins: PluginRuntimeSnapshot[];
  /** Overlay mode and game attachment/focus state. */
  overlayStatus: OverlayStatus;
  /** Latest poe.ninja economy summary. */
  economy: EconomySnapshot;
  rateLimit: RateLimitSnapshot;
  availableLeagues: string[];
  leagueDetection: LeagueDetectionResult;
  installedBrowsers: InstalledBrowser[];
  /** Latest zone from `Client.txt`, or `null` before the first zone change. */
  currentZone: string | null;
  /** Latest character level-up detected from `Client.txt`, or `null`. */
  characterLevel: CharacterLevelState | null;
  /** Most recently captured or pasted item with its estimate and links. */
  parsedItemResult: ParsedItemResponse | null;
  /** Item the Price Check hotkey just captured, until its Trade2 search has finished. */
  autoSearchItem: ParsedItem | null;
  /** Path of Building (PoE 2) runtime and auto-updater status. */
  pobRuntimeStatus: PobRuntimeStatus;
  /** Metadata list of saved Path of Building (PoE 2) builds. */
  pobBuilds: PobSavedBuildMeta[];
  /** Currently active Path of Building (PoE 2) build document, or `null`. */
  pobActiveBuild: PobBuildDocument | null;
  /** Latest calculation summary for the active PoB 2 build, or `null`. */
  pobActiveSummary: PobCalculationSummary | null;
  /** Loaded upstream PoE 2 passive tree graph for canvas & HUD guidance. */
  pobTreeGraph: PobTreeGraph | null;
  /**
   * Tree version asked for by the last load; `pobTreeGraph` and `pobTreeError` are its result. It
   * differs from `pobTreeGraph.version` when the runtime lacks that version and sent its latest tree.
   */
  pobTreeVersion: string | null;
  /** `true` while the passive tree graph is loading from Main/Lua worker. */
  pobTreeLoading: boolean;
  /** Non-null when the last passive tree graph load failed (prevents automatic retry loops). */
  pobTreeError: string | null;
  /**
   * ID of the plugin whose `FullViewportOverlayComponent` is open (e.g. the PoB passive tree
   * overlay), or `null` when none is open.
   */
  fullViewportOverlayPluginId: string | null;
  /** Latest clipboard item upgrade delta evaluation for the HUD card. */
  pobItemDelta: PobItemDeltaResult | null;
  /** Recent `Client.txt` level-up pulse surfaced on the Next Passive Nodes HUD. */
  pobLevelUpPulse: { level: number; className: string; atMs: number } | null;
  /** Zone in which the user hid the Quick Bar, or `null`. Entering another zone clears it. */
  presetBarHiddenZone: string | null;
  /** `true` after the user hid the Next Passive Nodes HUD, until the next level-up. */
  nextPassivesHudHidden: boolean;
  /**
   * Optional passive node comparison injected from the Build Migration Guide: `nodes` is the
   * baseline and `specIndex` the stage of the active build it is compared with.
   */
  pobTreeCompareOverride: { label: string; nodes: number[]; specIndex: number } | null;
  /** `true` while a PoB build mutation or calculation IPC call is in flight. */
  pobBusy: boolean;
  /** Number of PoB actions in flight; `pobBusy` turns `false` when the last one ends. */
  pobActionsRunning: number;
  /** Cached public/imported stash items. */
  stashSnapshot: StashSyncSnapshot | null;
  stashSyncing: boolean;
  stashDetectingAccount: boolean;
  activeStashRegex: string;
  stashRailScrollOffset: number;
  stashCalibrating: boolean;
  regexDraft: RegexDraftState;
  wikiSearchDraft: WikiSearchDraftState;
  updateState: UpdateState;
  dbStats: LocalDatabaseStats | null;
  debugLoggingEnabled: boolean;
  debugLogPath: string | null;
  /** Toast currently displayed, if any. */
  toast: ToastNotice | null;

  initialize: () => Promise<void>;
  setActiveTab: (tab: ToolModuleId) => void;
  /** Enables or disables a plugin via IPC; shows a warning toast if the registry rejects it. */
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  /** Validates and stores a plugin config patch via IPC; invalid patches show a warning toast. */
  updatePluginConfig: (pluginId: string, patch: Record<string, unknown>) => Promise<void>;
  /** Resets a plugin's config to its defaults. */
  resetPluginConfig: (pluginId: string) => Promise<void>;
  /** Whether a plugin is currently enabled. */
  isPluginEnabled: (pluginId: string) => boolean;
  /** Returns a plugin's snapshot typed with its config, or `undefined`. */
  getPluginSnapshot: <TConfig = Record<string, unknown>>(
    pluginId: string,
  ) => PluginRuntimeSnapshot<TConfig> | undefined;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  updatePanelLayout: (panelId: OverlayPanelId, patch: Partial<PanelLayoutConfig>) => Promise<void>;
  resetPanelLayouts: () => Promise<void>;
  resetHotkeys: () => Promise<void>;
  detectLeagueNow: () => Promise<void>;
  rescanBrowsers: () => Promise<void>;
  refreshEconomy: () => Promise<void>;
  setOverlayMode: (mode: OverlayMode) => Promise<void>;
  /** Returns focus to PoE 2 (back to click-through HUD mode). */
  dismissOverlayToGame: () => Promise<void>;
  parseItemText: (rawText: string) => Promise<void>;
  captureClipboardItem: () => Promise<void>;
  setActiveStashRegex: (regex: string) => void;
  clearActiveStashRegex: () => void;
  setStashRailScrollOffset: (offset: number) => void;
  setStashCalibrating: (calibrating: boolean) => void;
  syncPublicStash: (accountName?: string, force?: boolean) => Promise<StashSyncSnapshot>;
  detectStashAccount: (openLoginIfNeeded?: boolean) => Promise<void>;
  importStashSnapshotFile: () => Promise<StashSyncSnapshot | null>;
  clearStashSnapshot: () => Promise<void>;
  updateStashSearchConfig: (
    patch: Partial<Omit<StashSearchConfig, 'rail'>> & { rail?: Partial<StashRailCalibration> },
  ) => Promise<void>;
  updateRegexDraft: (patch: Partial<RegexDraftState>) => void;
  updateWikiSearchDraft: (patch: Partial<WikiSearchDraftState>) => void;
  loadStarterRegexPresets: () => Promise<void>;
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  installUpdateAndRestart: () => Promise<void>;
  refreshDbStats: () => Promise<void>;
  clearApiCache: () => Promise<void>;
  /** Opens a plugin's full-viewport overlay surface, or closes the open one with `null`. */
  setFullViewportOverlay: (pluginId: string | null) => void;
  /** PoB slice: opens or closes the PoB passive tree overlay (loading the tree graph on open). */
  setPobTreeOverlayOpen: (open: boolean) => void;
  /** Sets or clears a custom comparison node set rendered as a diff on the passive tree overlay. */
  setPobTreeCompareOverride: (override: ToolkitState['pobTreeCompareOverride']) => void;
  /** Dismisses the currently displayed PoB clipboard Item Upgrade Delta Card. */
  dismissPobItemDelta: () => void;
  /** Clears the active level-up pulse badge on the Next Passive Nodes HUD. */
  clearPobLevelUpPulse: () => void;
  /**
   * Loads the upstream PoE 2 passive skill tree graph (cached in Main SQLite), by default in the
   * version of the stage on screen. Replaces a graph of another version. Returns `null` when the
   * load failed or another one is still running.
   */
  pobLoadTreeGraph: (treeVersion?: string) => Promise<PobTreeGraph | null>;
  /**
   * Creates a new blank PoB 2 build and shows it, unless `activate` is `false`. Returns `true` on
   * success.
   */
  pobCreateBuild: (params?: PobCreateBuildRequest) => Promise<boolean>;
  /**
   * Saves and optionally recalculates a modified PoB 2 build document. Pass a function to edit the
   * build on screen: it runs on the newest version, after any equip or tree edit Main is still
   * saving. The result is shown at once. Returns `true` when it saved without a warning, so callers
   * do not replace a warning with their own toast, `false` when it saved with a warning, and `null`
   * when it did not save.
   */
  pobSaveBuild: (
    build: PobBuildDocument | ((current: PobBuildDocument) => PobBuildDocument),
    options?: { setActive?: boolean; recalculate?: boolean },
  ) => Promise<boolean | null>;
  /** Switches the active PoB 2 build. */
  pobSelectBuild: (id: string) => Promise<void>;
  /** Duplicates an existing PoB 2 build. */
  pobCloneBuild: (id: string, newName?: string) => Promise<void>;
  /** Deletes a saved PoB 2 build. */
  pobDeleteBuild: (id: string) => Promise<void>;
  /** Imports a PoB 2 build from a share code, XML document, or `pobb.in` link. */
  pobImportBuild: (params: PobImportBuildRequest) => Promise<boolean>;
  /** Opens a native file dialog to import a `.xml` or `.build` PoB 2 build. */
  pobImportBuildFile: () => Promise<boolean>;
  /** Opens a native file dialog to import a PoE 2 in-game Build Planner (`.build`) file. */
  pobImportInGameBuildFile: () => Promise<boolean>;
  /** Exports a saved PoB 2 build as a share code, XML string, `pobb.in` URL, or `.build` JSON. */
  pobExportBuild: (
    buildId: string,
    format: 'code' | 'xml' | 'pobbin' | 'ingame-json',
    specIndex?: number,
  ) => Promise<string | null>;
  /** Opens a native save dialog to write a PoB 2 `.xml` build file. */
  pobExportBuildFile: (buildId: string) => Promise<void>;
  /** Opens a native save dialog to write a PoE 2 `.build` JSON file for one stage or snapshot. */
  pobExportInGameBuildFile: (
    buildId: string,
    options?: { specIndex?: number; snapshotId?: string },
  ) => Promise<void>;
  /** Atomically writes one stage, all stages, or a snapshot straight into PoE 2's `BuildPlanner` folder. */
  pobSyncToBuildPlanner: (
    params: PobSyncToBuildPlannerRequest,
  ) => Promise<PobSyncToBuildPlannerResult | null>;
  /** Triggers an upstream Lua recalculation for a PoB 2 build. */
  pobCalculateBuild: (buildId?: string) => Promise<void>;
  /** Equips an item into a PoB 2 build slot and recalculates. Returns `true` on success. */
  pobEquipItem: (params: PobEquipItemRequest) => Promise<boolean>;
  /** Equips the currently copied in-game clipboard item into the active build. */
  pobEquipClipboardItem: (slot?: string) => Promise<void>;
  /**
   * Updates passive tree allocations, planned progression queue, or character metadata. Returns
   * `true` on success.
   */
  pobUpdatePassives: (params: PobUpdatePassivesRequest) => Promise<boolean>;
  /**
   * Applies an incremental passive tree edit: optimistically to the local active build, then in
   * Main against the latest saved build (rapid edits compose; none are lost).
   */
  pobEditPassiveTree: (buildId: string, edit: PobPassiveTreeEdit) => Promise<boolean>;
  /** Checks GitHub Releases for a newer upstream `PathOfBuilding-PoE2` runtime. */
  pobCheckRuntimeUpdate: () => Promise<void>;
  /** Downloads, smoke-tests, and activates the latest upstream `PathOfBuilding-PoE2` runtime. */
  pobInstallRuntimeUpdate: () => Promise<void>;
  /** Rolls back the active upstream PoB runtime to an installed version. */
  pobRollbackRuntime: (version: string) => Promise<void>;
  /** Shows a toast for a few seconds. */
  showToast: (message: string, tone?: 'info' | 'success' | 'warn') => void;
}

/** Monotonic counter of build edit requests; only the newest response replaces the document. */
let pobEditSeq = 0;
/** Number of build edit requests awaiting a response. */
let pobEditsInFlight = 0;

/** Applies a build edit response unless a newer edit or a build switch has made it stale. */
function applyPobEdit(state: ToolkitState, res: PobBuildMutationResult, seq: number): Partial<ToolkitState> {
  const newest = seq === pobEditSeq;
  const onScreen = state.pobActiveBuild?.id === res.doc.id;
  return {
    ...(newest ? { pobBuilds: res.builds } : {}),
    ...(newest && onScreen ? { pobActiveBuild: res.doc } : {}),
    // A pending summary is the previous one; the fresh one arrives via onPobActiveBuildChanged.
    // Main calculates in order, so an older edit's summary still improves on the one shown.
    ...(onScreen && !res.summaryPending && (newest || res.summary) ? { pobActiveSummary: res.summary } : {}),
  };
}

/** Monotonic counter of requests that change which build is shown; only the newest may show its result. */
let pobSwitchSeq = 0;

/** Shows the build a switch request returned, unless a newer request has been made since. */
function applyPobSwitch(res: PobBuildMutationResult, seq: number): Partial<ToolkitState> {
  return seq === pobSwitchSeq
    ? { pobActiveBuild: res.doc, pobActiveSummary: res.summary, pobBuilds: res.builds }
    : {};
}

/** After a failed edit, reloads the build from Main if it is still the one on screen. */
async function resyncPobBuild(seq: number, buildId: string | undefined): Promise<void> {
  const active = await window.poetoolkit.pobGetActiveBuild().catch(() => null);
  const shown = useToolkitStore.getState().pobActiveBuild;
  if (
    seq === pobEditSeq &&
    active &&
    (!buildId || active.doc.id === buildId) &&
    (!shown || shown.id === active.doc.id)
  ) {
    useToolkitStore.setState({ pobActiveBuild: active.doc, pobActiveSummary: active.summary });
  }
}

/** Equips and tree edits that Main has not answered yet. Main applies these to its own saved build. */
const pobMainEdits = new Set<Promise<boolean>>();

/** Sends an equip or tree edit to Main and shows the build it returns. Returns `true` on success. */
function runPobMainEdit(
  request: () => Promise<PobBuildMutationResult>,
  buildId: string | undefined,
  failure: string,
): Promise<boolean> {
  const seq = ++pobEditSeq;
  pobEditsInFlight++;
  const run = async () => {
    try {
      const res = await request();
      useToolkitStore.setState((state) => applyPobEdit(state, res, seq));
      return true;
    } catch (err) {
      useToolkitStore.getState().showToast(errorMessage(err, failure), 'warn');
      await resyncPobBuild(seq, buildId);
      return false;
    } finally {
      pobEditsInFlight--;
      pobMainEdits.delete(edit);
    }
  };
  const edit: Promise<boolean> = run();
  pobMainEdits.add(edit);
  return edit;
}

/** Rebuilds the links and prices of the item on screen for the current league. */
async function refreshItemForLeague(): Promise<void> {
  const item = useToolkitStore.getState().parsedItemResult?.item;
  if (!item) return;
  const fresh = await window.poetoolkit.parseItemText(item.rawText).catch(() => null);
  if (!fresh?.item) return;
  const { instantPrice, estimate, links } = fresh;
  // Keep the item object: the price check resets the user's filters when it changes.
  useToolkitStore.setState(({ parsedItemResult: shown }) =>
    shown?.item === item ? { parsedItemResult: { ...shown, instantPrice, estimate, links } } : {},
  );
}

// StrictMode can call initialize again before the first IPC response arrives.
function shareStartup(start: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return () => pending ??= start().finally(() => { pending = undefined; });
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let regexDraftSaveTimer: ReturnType<typeof setTimeout> | null = null;
let wikiDraftSaveTimer: ReturnType<typeof setTimeout> | null = null;

function schedulePersistRegexDraft(draft: RegexDraftState): void {
  if (regexDraftSaveTimer) clearTimeout(regexDraftSaveTimer);
  regexDraftSaveTimer = setTimeout(() => {
    void window.poetoolkit.saveUiDraft('regexDraft', {
      target: draft.target,
      category: draft.category,
      baseItems: draft.baseItems,
      selectedStats: draft.selectedStats,
      baseQuery: draft.baseQuery,
      statQuery: draft.statQuery,
      customIncludes: draft.customIncludes,
      customExcludes: draft.customExcludes,
      includeMode: draft.includeMode,
      manualRegex: draft.manualRegex,
      presetName: draft.presetName,
      presetTarget: draft.presetTarget,
    });
  }, 350);
}

function schedulePersistWikiDraft(draft: WikiSearchDraftState): void {
  if (wikiDraftSaveTimer) clearTimeout(wikiDraftSaveTimer);
  wikiDraftSaveTimer = setTimeout(() => {
    void window.poetoolkit.saveUiDraft('wikiSearchDraft', {
      query: draft.query,
      category: draft.category,
      expandedId: draft.expandedId,
      wikiHits: draft.wikiHits.slice(0, 8),
      activeSummary: draft.activeSummary,
    });
  }, 350);
}

/**
 * The renderer's single Zustand store (see {@link ToolkitState}).
 *
 * Call `initialize()` once at startup: it subscribes to every `window.poetoolkit.on*` event and
 * hydrates from `getInitialState`. Read state with narrow selectors so components re-render
 * only when their slice changes.
 *
 * @example
 * ```tsx
 * const currentZone = useToolkitStore((s) => s.currentZone);
 * const snapshot = useToolkitStore((s) => s.getPluginSnapshot<MyPluginConfig>('my-plugin'));
 * const showToast = useToolkitStore((s) => s.showToast);
 * ```
 */
export const useToolkitStore = create<ToolkitState>((set, get) => ({
  initialized: false,
  appVersion: POETOOLKIT_VERSION,
  activeTab: 'price-check',
  anchorPoint: null,
  settings: DEFAULT_APP_SETTINGS,
  plugins: [],
  overlayStatus: {
    platform: 'win32',
    mode: 'companion',
    gameAttached: false,
    gameFocused: false,
    hasUipiAccess: true,
    gameWindowTitle: 'Path of Exile 2',
    supportsNativeOverlay: false,
    supportsGlobalHooks: false,
    driverName: 'initializing',
  },
  economy: {
    league: 'Conquerors of Wraeclast',
    updatedAtMs: 0,
    entriesCount: 0,
    source: 'fallback',
  },
  rateLimit: {
    windows: [],
    nextAllowedAtMs: 0,
    isThrottled: false,
    waitMs: 0,
  },
  availableLeagues: [
    'Conquerors of Wraeclast',
    'HC Conquerors of Wraeclast',
    'Standard',
    'Hardcore',
  ],
  leagueDetection: { league: null, source: 'none' },
  installedBrowsers: [
    { id: 'system-default', name: 'System Default Browser', executablePath: '', isSystemDefault: true },
  ],
  currentZone: null,
  characterLevel: null,
  parsedItemResult: null,
  autoSearchItem: null,
  pobRuntimeStatus: { ...INITIAL_POB_RUNTIME_STATUS },
  pobBuilds: [],
  pobActiveBuild: null,
  pobActiveSummary: null,
  pobTreeGraph: null,
  pobTreeVersion: null,
  pobTreeLoading: false,
  pobTreeError: null,
  fullViewportOverlayPluginId: null,
  pobItemDelta: null,
  pobLevelUpPulse: null,
  presetBarHiddenZone: null,
  nextPassivesHudHidden: false,
  pobTreeCompareOverride: null,
  pobBusy: false,
  pobActionsRunning: 0,
  stashSnapshot: null,
  stashSyncing: false,
  stashDetectingAccount: false,
  activeStashRegex: '',
  stashRailScrollOffset: 0,
  stashCalibrating: false,
  regexDraft: { ...INITIAL_REGEX_DRAFT },
  wikiSearchDraft: { ...INITIAL_WIKI_SEARCH_DRAFT },
  updateState: { ...INITIAL_UPDATE_STATE },
  dbStats: null,
  debugLoggingEnabled: false,
  debugLogPath: null,
  toast: null,

  showToast: (message, tone = 'info') => {
    // The message can name the account or a local path, so it stays out of the log.
    logUiAction('toast', { tone }, tone === 'warn' ? 'warn' : 'debug');
    if (toastTimer) clearTimeout(toastTimer);
    const id = Date.now();
    set({ toast: { id, message, tone } });
    toastTimer = setTimeout(() => {
      set((state) => (state.toast?.id === id ? { toast: null } : state));
    }, 3000);
  },

  initialize: shareStartup(async () => {
    if (get().initialized) return;
    const api = window.poetoolkit;
    // Main can push changes while the snapshot is in flight. Hold them back and apply them on top
    // of it, so none is lost and the older snapshot cannot overwrite them.
    let held: Array<() => void> | null = [];
    const unsubscribe: Array<() => void> = [];
    const on = <T>(subscribe: (cb: (value: T) => void) => () => void, handle: (value: T) => void) => {
      unsubscribe.push(
        subscribe((value) => {
          if (held) held.push(() => handle(value));
          else handle(value);
        }),
      );
    };

    on(api.onPluginsChanged, (plugins) => {
      set((state) => {
        const isDisabled = (id: string | null) =>
          id !== null && plugins.some((p) => p.manifest.id === id && !p.enabled);
        const currentIsDisabledPlugin = state.activeTab !== 'settings' && isDisabled(state.activeTab);
        const fallbackTab: ToolModuleId = currentIsDisabledPlugin
          ? ((plugins.find((p) => p.enabled)?.manifest.id as ToolModuleId | undefined) ?? 'settings')
          : state.activeTab;
        return {
          plugins,
          activeTab: fallbackTab,
          // A disabled plugin's full-viewport overlay closes with it.
          ...(isDisabled(state.fullViewportOverlayPluginId) ? { fullViewportOverlayPluginId: null } : {}),
          // PoB slice: drop transient HUD state so it does not reappear on re-enable.
          ...(isDisabled(POB_PLUGIN.manifest.id)
            ? { pobItemDelta: null, pobLevelUpPulse: null, nextPassivesHudHidden: false }
            : {}),
          ...(isDisabled(REGEX_SEARCH_PLUGIN.manifest.id) ? { presetBarHiddenZone: null } : {}),
        };
      });
    });

    on(api.onOverlayStatus, (overlayStatus) => {
      set((state) => ({
        overlayStatus,
        stashCalibrating: overlayStatus.mode === 'interactive' ? state.stashCalibrating : false,
        fullViewportOverlayPluginId:
          overlayStatus.gameAttached && overlayStatus.mode !== 'interactive'
            ? null
            : state.fullViewportOverlayPluginId,
      }));
    });

    on(api.onGameLogEvent, (ev: GameLogEvent) => {
      if (ev.type === 'zone-entered') {
        const shouldClear = selectPluginConfig(get().plugins, REGEX_SEARCH_PLUGIN)
          .autoClearStashOnZoneLeave;
        set((state) => ({
          currentZone: ev.zoneName,
          activeStashRegex: shouldClear && state.currentZone !== ev.zoneName ? '' : state.activeStashRegex,
          presetBarHiddenZone: state.presetBarHiddenZone === ev.zoneName ? ev.zoneName : null,
        }));
      } else if (ev.type === 'level-up' && ev.isOwnCharacter === true) {
        // Match main's character state. A disabled build plugin cannot identify the player.
        set({
          characterLevel: {
            characterName: ev.characterName,
            className: ev.className,
            level: ev.level,
            updatedAtMs: Date.now(),
          },
          pobLevelUpPulse: {
            level: ev.level,
            className: ev.className,
            atMs: Date.now(),
          },
          nextPassivesHudHidden: false,
        });
      }
    });

    on(api.onPobRuntimeStatus, (pobRuntimeStatus) => {
      set((state) => ({
        pobRuntimeStatus,
        // Clear any prior tree-load error when a runtime becomes ready so the UI can load it.
        pobTreeError: pobRuntimeStatus.ready ? null : state.pobTreeError,
        // A background install or rollback changes the tree data: reload the graph on next use.
        // An install can keep the version (same release from another repository) and ends in 'ready'.
        pobTreeGraph:
          state.pobTreeGraph && pobRuntimeStatus.activeVersion &&
          (state.pobTreeGraph.runtimeVersion !== pobRuntimeStatus.activeVersion ||
            (pobRuntimeStatus.updateStatus === 'ready' && state.pobRuntimeStatus.updateStatus !== 'ready'))
            ? null
            : state.pobTreeGraph,
      }));
    });

    on(api.onPobItemDelta, (pobItemDelta) => {
      set({ pobItemDelta });
    });

    on(api.onPobActiveBuildChanged, (payload) => {
      set((state) => {
        // While edits are in flight the local (optimistic) doc is newer than this broadcast;
        // keep it and take only the summary and build list.
        const keepLocalDoc =
          pobEditsInFlight > 0 && state.pobActiveBuild?.id === payload.build?.id;
        return {
          pobActiveBuild: keepLocalDoc ? state.pobActiveBuild : payload.build,
          pobActiveSummary: payload.summary,
          pobBuilds: payload.builds,
        };
      });
      if (payload.calculationError) {
        get().showToast(`Saved, but the build could not be calculated: ${payload.calculationError}`, 'warn');
      }
      void get().refreshDbStats();
    });

    on(api.onLeagueSync, (payload) => {
      set((state) => ({
        availableLeagues: payload.availableLeagues,
        leagueDetection: payload.leagueDetection,
        settings: payload.settings,
        economy: payload.economy ?? state.economy,
      }));
      void refreshItemForLeague();
      void get().refreshDbStats();
    });

    on(api.onStashAccountDetected, (payload) => {
      set({ settings: payload.settings });
      get().showToast(`Auto-detected PoE 2 account: ${payload.accountName}`, 'success');
      void get().syncPublicStash(payload.accountName, false);
    });

    on(api.onStashSynced, (snapshot) => {
      set({ stashSnapshot: snapshot });
      void get().refreshDbStats();
    });

    on(api.onUpdateStatus, (updateState) => {
      set({ updateState });
    });

    on(api.onHotkeyTriggered, (ev) => {
      if (ev.toastMessage) {
        get().showToast(ev.toastMessage, 'warn');
        return;
      }
      if (ev.openFullViewportOverlay && ev.activeModule) {
        const state = get();
        if (state.fullViewportOverlayPluginId === ev.activeModule) {
          set({ fullViewportOverlayPluginId: null });
          if (state.overlayStatus.gameAttached) {
            void state.dismissOverlayToGame();
          }
          return;
        }
        set({
          activeTab: ev.activeModule,
          fullViewportOverlayPluginId: ev.activeModule,
          anchorPoint: ev.anchorPoint ?? null,
        });
        return;
      }
      if (ev.activeModule) {
        set((state) => {
          const nextDraft = ev.preferredRegexTarget
            ? {
                ...state.regexDraft,
                target: ev.preferredRegexTarget,
                ...(ev.preferredRegexTarget === 'vendor'
                  ? { category: 'vendor-stash' as const }
                  : {}),
              }
            : state.regexDraft;
          if (ev.preferredRegexTarget) {
            schedulePersistRegexDraft(nextDraft);
          }
          return {
            activeTab: ev.activeModule!,
            fullViewportOverlayPluginId: null,
            anchorPoint: ev.anchorPoint ?? null,
            ...(ev.capturedItem?.item
              ? { parsedItemResult: ev.capturedItem, autoSearchItem: ev.capturedItem.item }
              : {}),
            regexDraft: nextDraft,
          };
        });
      }
    });

    let initial: Awaited<ReturnType<typeof api.getInitialState>>;
    try {
      initial = await api.getInitialState();
    } catch (err) {
      unsubscribe.forEach((off) => off());
      throw err;
    }
    setRendererDebugLogging(Boolean(initial.debugLoggingEnabled));

    if (initial.debugLoggingEnabled) {
      window.addEventListener('error', (ev) => {
        logUiAction('window:error', { message: ev.message, filename: ev.filename, line: ev.lineno }, 'error');
      });
      window.addEventListener('unhandledrejection', (ev) => {
        logUiAction(
          'window:unhandledrejection',
          { reason: ev.reason instanceof Error ? ev.reason.message : String(ev.reason) },
          'error',
        );
      });
    }

    const firstEnabledTab: ToolModuleId =
      (initial.plugins.find((p) => p.enabled)?.manifest.id as ToolModuleId | undefined) ?? 'settings';

    set({
      initialized: true,
      appVersion: initial.appVersion || POETOOLKIT_VERSION,
      activeTab: firstEnabledTab,
      settings: initial.settings,
      plugins: initial.plugins,
      overlayStatus: initial.overlayStatus,
      economy: initial.economy,
      rateLimit: initial.rateLimit,
      availableLeagues: initial.availableLeagues,
      leagueDetection: initial.leagueDetection,
      installedBrowsers: initial.installedBrowsers,
      currentZone: initial.currentZone,
      characterLevel: initial.characterLevel,
      stashSnapshot: initial.stashSnapshot,
      pobRuntimeStatus: initial.pobRuntimeStatus ?? { ...INITIAL_POB_RUNTIME_STATUS },
      pobBuilds: initial.pobBuilds ?? [],
      pobActiveBuild: initial.pobActiveBuild?.doc ?? null,
      pobActiveSummary: initial.pobActiveBuild?.summary ?? null,
      updateState: initial.updateState,
      dbStats: initial.dbStats,
      debugLoggingEnabled: initial.debugLoggingEnabled,
      debugLogPath: initial.debugLogPath,
      regexDraft: seedRegexDraft(
        mergePersistedRegexDraft(initial.persistedDrafts?.regexDraft),
        selectPluginConfig(initial.plugins, REGEX_SEARCH_PLUGIN).defaultTarget,
      ),
      wikiSearchDraft: seedWikiDraft(
        mergePersistedWikiDraft(initial.persistedDrafts?.wikiSearchDraft),
        selectPluginConfig(initial.plugins, WIKI_LOOKUP_PLUGIN).defaultCategory,
      ),
    });
    logUiAction('renderer:initialized', {
      appVersion: initial.appVersion,
      mode: initial.overlayStatus.mode,
      gameAttached: initial.overlayStatus.gameAttached,
      league: initial.settings.league,
      currentZone: initial.currentZone,
      enabledPlugins: initial.plugins.filter((p) => p.enabled).map((p) => p.manifest.id),
    });

    const missed = held;
    held = null;
    missed.forEach((apply) => apply());

    // Parsing waits for Trade2 data, which can take a while to download, so it must not delay startup.
    void api
      .parseItemText(POE2_SAMPLE_ITEMS[0].clipboardText)
      .then((sample) => {
        if (!get().parsedItemResult) set({ parsedItemResult: sample });
      })
      .catch(() => logUiAction('sampleItem:failed', undefined, 'warn'));
  }),

  setActiveTab: (tab) => {
    logUiAction('tab:select', { tab });
    set({ activeTab: tab });
  },

  setPluginEnabled: async (pluginId, enabled) => {
    const res = await window.poetoolkit.setPluginEnabled(pluginId, enabled);
    set((state) => {
      const currentIsDisabledPlugin =
        state.activeTab !== 'settings' &&
        res.plugins.some((p) => p.manifest.id === state.activeTab && !p.enabled);
      const fallbackTab: ToolModuleId = currentIsDisabledPlugin
        ? ((res.plugins.find((p) => p.enabled)?.manifest.id as ToolModuleId | undefined) ?? 'settings')
        : state.activeTab;
      return {
        plugins: res.plugins,
        settings: res.settings,
        activeTab: fallbackTab,
      };
    });
    const target = res.plugins.find((p) => p.manifest.id === pluginId);
    if (!res.ok) {
      get().showToast(res.error ?? `Unable to update plugin "${pluginId}".`, 'warn');
    } else if (target) {
      get().showToast(
        `${target.manifest.name} ${enabled ? 'enabled' : 'disabled'}`,
        enabled ? 'success' : 'info',
      );
    }
  },

  updatePluginConfig: async (pluginId, patch) => {
    const res = await window.poetoolkit.updatePluginConfig(pluginId, patch);
    set({ plugins: res.plugins, settings: res.settings });
    if (!res.ok) {
      get().showToast(res.error ?? `Invalid configuration for "${pluginId}".`, 'warn');
    }
  },

  resetPluginConfig: async (pluginId) => {
    const res = await window.poetoolkit.resetPluginConfig(pluginId);
    set({ plugins: res.plugins, settings: res.settings });
    const target = res.plugins.find((p) => p.manifest.id === pluginId);
    if (!res.ok) {
      get().showToast(res.error ?? `Could not reset plugin "${pluginId}".`, 'warn');
    } else {
      get().showToast(
        `Reset ${target?.manifest.name ?? pluginId} settings to defaults`,
        'info',
      );
    }
  },

  isPluginEnabled: (pluginId) => {
    const snap = get().plugins.find((p) => p.manifest.id === pluginId);
    return snap ? snap.enabled : true;
  },

  getPluginSnapshot: <TConfig = Record<string, unknown>>(pluginId: string) => {
    return get().plugins.find((p) => p.manifest.id === pluginId) as
      | PluginRuntimeSnapshot<TConfig>
      | undefined;
  },

  updateSettings: async (patch) => {
    const updated = await window.poetoolkit.updateSettings(patch);
    set({ settings: updated });
    // The links change now; the prices follow with event:leagueSync, once they are downloaded.
    if (patch.league) void refreshItemForLeague();
  },

  updatePanelLayout: async (panelId, patch) => {
    const updated = await window.poetoolkit.updatePanelLayout(panelId, patch);
    set({ settings: updated });
  },

  resetPanelLayouts: async () => {
    const updated = await window.poetoolkit.resetPanelLayouts();
    set({ settings: updated });
    get().showToast('Reset all overlay panel positions & sizes to defaults', 'info');
  },

  resetHotkeys: async () => {
    const updated = await window.poetoolkit.resetHotkeys();
    set({ settings: updated });
    get().showToast('Reset all hotkeys to default bindings', 'info');
  },

  detectLeagueNow: async () => {
    const payload = await window.poetoolkit.detectLeague();
    set((state) => ({
      availableLeagues: payload.availableLeagues,
      leagueDetection: payload.leagueDetection,
      settings: payload.settings,
      economy: payload.economy ?? state.economy,
    }));
    get().showToast(
      payload.leagueDetection.league
        ? `Active league: ${payload.leagueDetection.league} (${payload.leagueDetection.detail ?? payload.leagueDetection.source})`
        : 'Could not auto-detect league; choose manually.',
      payload.leagueDetection.league ? 'success' : 'warn',
    );
  },

  rescanBrowsers: async () => {
    const installedBrowsers = await window.poetoolkit.getInstalledBrowsers();
    set({ installedBrowsers });
    get().showToast(`Detected ${Math.max(0, installedBrowsers.length - 1)} installed browser(s)`, 'info');
  },

  refreshEconomy: async () => {
    const economy = await window.poetoolkit.refreshEconomy(get().settings.league);
    set({ economy });
    void get().refreshDbStats();
    get().showToast(
      economy.source === 'poe.ninja'
        ? `Synced ${economy.entriesCount} poe.ninja prices (${economy.league})`
        : economy.error || 'Using offline reference prices',
      economy.source === 'poe.ninja' ? 'success' : 'warn',
    );
  },

  setOverlayMode: async (mode) => {
    const status = await window.poetoolkit.setOverlayMode(mode);
    set({ overlayStatus: status });
  },

  dismissOverlayToGame: async () => {
    logUiAction('overlay:dismissToGame', { activeTab: get().activeTab });
    set({ stashCalibrating: false, fullViewportOverlayPluginId: null });
    await window.poetoolkit.focusGame();
  },

  setActiveStashRegex: (regex) => set({ activeStashRegex: regex }),
  clearActiveStashRegex: () => set({ activeStashRegex: '' }),
  setStashRailScrollOffset: (offset) => set({ stashRailScrollOffset: Math.max(0, offset) }),
  setStashCalibrating: (calibrating) => set({ stashCalibrating: calibrating }),

  syncPublicStash: async (accountName, force = true) => {
    set({ stashSyncing: true });
    try {
      const snapshot = await window.poetoolkit.syncPublicStash(accountName, force);
      const refreshed = await window.poetoolkit.getInitialState();
      set({
        stashSnapshot: snapshot.error && snapshot.items.length === 0 ? get().stashSnapshot : snapshot,
        settings: refreshed.settings,
        dbStats: refreshed.dbStats,
        stashSyncing: false,
      });
      if (snapshot.error) {
        get().showToast(snapshot.error, 'warn');
      } else if (snapshot.items.length === 0) {
        get().showToast(
          `No Public items found for "${snapshot.accountName}" in ${snapshot.league}. Mark tabs Public in PoE 2 first.`,
          'warn',
        );
      } else {
        get().showToast(
          `Synced ${snapshot.items.length} items across ${snapshot.tabs.length} public tab(s) into SQLite!`,
          'success',
        );
      }
      return snapshot;
    } finally {
      set({ stashSyncing: false });
    }
  },

  detectStashAccount: async (openLoginIfNeeded = true) => {
    set({ stashDetectingAccount: true });
    try {
      const res = await window.poetoolkit.detectStashAccount(openLoginIfNeeded);
      if (res.accountName) {
        get().showToast(
          `Detected account: ${res.accountName} (${res.detail ?? res.source})`,
          'success',
        );
      } else if (openLoginIfNeeded) {
        get().showToast(
          'Sign in with Steam/GGG in the opened window — PoEToolkit will capture your AccountName automatically!',
          'info',
        );
      }
    } finally {
      set({ stashDetectingAccount: false });
    }
  },

  importStashSnapshotFile: async () => {
    const snapshot = await window.poetoolkit.importStashSnapshotFile();
    if (!snapshot) return null;
    if (snapshot.error && snapshot.items.length === 0) {
      get().showToast(snapshot.error, 'warn');
      return snapshot;
    }
    const refreshed = await window.poetoolkit.getInitialState();
    set({ stashSnapshot: snapshot, settings: refreshed.settings, dbStats: refreshed.dbStats });
    get().showToast(
      `Imported ${snapshot.items.length} items across ${snapshot.tabs.length} tab(s) into SQLite`,
      'success',
    );
    return snapshot;
  },

  clearStashSnapshot: async () => {
    await window.poetoolkit.clearStashSnapshot();
    const dbStats = await window.poetoolkit.getDatabaseStats();
    set({ stashSnapshot: null, activeStashRegex: '', dbStats });
    get().showToast('Cleared SQLite stash cache', 'info');
  },

  updateStashSearchConfig: async (patch) => {
    const updated = await window.poetoolkit.updateStashSearchConfig(patch);
    set({ settings: updated });
  },

  updateRegexDraft: (patch) =>
    set((state) => {
      const next = { ...state.regexDraft, ...patch };
      schedulePersistRegexDraft(next);
      return { regexDraft: next };
    }),

  updateWikiSearchDraft: (patch) =>
    set((state) => {
      const next = { ...state.wikiSearchDraft, ...patch };
      schedulePersistWikiDraft(next);
      return { wikiSearchDraft: next };
    }),

  loadStarterRegexPresets: async () => {
    const updated = await window.poetoolkit.loadStarterRegexPresets();
    set({ settings: updated });
    get().showToast('Loaded starter Vendor & Waystone presets!', 'success');
  },

  checkForUpdates: async () => {
    const state = await window.poetoolkit.checkForUpdates();
    set({ updateState: state });
    if (state.status === 'update-available') {
      get().showToast(`Update v${state.latestVersion} is available!`, 'success');
    } else if (state.status === 'up-to-date') {
      get().showToast(`You are on the latest version (v${state.currentVersion}).`, 'info');
    } else if (state.status === 'error') {
      get().showToast(state.error ?? 'Update check failed.', 'warn');
    }
  },

  downloadUpdate: async () => {
    const state = await window.poetoolkit.downloadUpdate();
    set({ updateState: state });
    if (state.status === 'ready-to-install') {
      get().showToast(`Update v${state.latestVersion} verified & ready to install!`, 'success');
    } else if (state.status === 'error') {
      get().showToast(state.error ?? 'Failed to download update.', 'warn');
    }
  },

  installUpdateAndRestart: async () => {
    const res = await window.poetoolkit.installUpdateAndRestart();
    if (!res.ok) {
      get().showToast(res.error ?? 'Failed to launch installer.', 'warn');
    }
  },

  refreshDbStats: async () => {
    const dbStats = await window.poetoolkit.getDatabaseStats();
    set({ dbStats });
  },

  clearApiCache: async () => {
    const dbStats = await window.poetoolkit.clearApiCache();
    set({ dbStats });
    get().showToast('Cleared local SQLite API response cache', 'info');
  },

  parseItemText: async (rawText) => {
    const parsedItemResult = await window.poetoolkit.parseItemText(rawText);
    if (!parsedItemResult.item) {
      get().showToast('Not a valid PoE 2 item copy (use Ctrl+Alt+C or Ctrl+C).', 'warn');
      return;
    }
    set({ parsedItemResult, activeTab: 'price-check' });
  },

  captureClipboardItem: async () => {
    const res = await window.poetoolkit.captureClipboardItem();
    if (!res.item) {
      get().showToast(
        `No PoE 2 item in clipboard — hover an item in-game and press ${get().settings.hotkeys.priceCheck || 'the Price Check hotkey'}.`,
        'warn',
      );
      return;
    }
    set({ parsedItemResult: res, activeTab: 'price-check' });
  },

  setFullViewportOverlay: (pluginId) => {
    set({ fullViewportOverlayPluginId: pluginId });
  },

  setPobTreeOverlayOpen: (open) => {
    get().setFullViewportOverlay(open ? POB_PLUGIN.manifest.id : null);
    if (!open && get().pobTreeCompareOverride) {
      set({ pobTreeCompareOverride: null });
    }
    if (open) {
      void get().pobLoadTreeGraph();
    }
  },

  setPobTreeCompareOverride: (override) => set({ pobTreeCompareOverride: override }),

  dismissPobItemDelta: () => set({ pobItemDelta: null }),

  clearPobLevelUpPulse: () => set({ pobLevelUpPulse: null }),

  pobLoadTreeGraph: async (treeVersion = wantedPobTreeVersion(get())) => {
    const existing = pobTreeGraphFor(get(), treeVersion);
    if (existing) return existing;
    // Views ask again when the running load ends and its graph is not the one they need.
    if (get().pobTreeLoading) return null;
    set({ pobTreeGraph: null, pobTreeVersion: treeVersion, pobTreeLoading: true, pobTreeError: null });
    try {
      const graph = await window.poetoolkit.pobGetTreeGraph(treeVersion || undefined);
      set({ pobTreeGraph: graph, pobTreeLoading: false, pobTreeError: null });
      return graph;
    } catch (err) {
      const message = errorMessage(err, 'Unable to load PoE 2 passive tree data.');
      set({ pobTreeLoading: false, pobTreeError: message });
      get().showToast(message, 'warn');
      return null;
    }
  },

  pobCreateBuild: async (params) => {
    const activates = params?.activate !== false;
    const seq = activates ? ++pobSwitchSeq : pobSwitchSeq;
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobCreateBuild(params);
      set(activates ? applyPobSwitch(res, seq) : { pobBuilds: res.builds });
      get().showToast(`Created build "${res.doc.name}"`, 'success');
      return true;
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to create build.'), 'warn');
      return false;
    } finally {
      set(endPobAction);
    }
  },

  pobSaveBuild: async (build, options) => {
    const id = get().pobActiveBuild?.id;
    // A save sends the whole document, so one without the item of an unanswered equip would drop
    // that item. Main answers these edits before it calculates, so the wait is short.
    while (pobMainEdits.size > 0) await Promise.all(pobMainEdits);
    let doc: PobBuildDocument;
    if (typeof build === 'function') {
      if (!id) return null;
      const shown = get().pobActiveBuild;
      const current =
        shown?.id === id ? shown : (await window.poetoolkit.pobGetBuild(id).catch(() => null))?.doc;
      if (!current) return null;
      doc = build(current);
    } else {
      doc = build;
    }
    const seq = ++pobEditSeq;
    pobEditsInFlight++;
    // Optimistic: an edit made before Main answers builds on this one instead of dropping it.
    set((state) => ({
      ...beginPobAction(state),
      pobActiveBuild: state.pobActiveBuild?.id === doc.id ? doc : state.pobActiveBuild,
    }));
    try {
      const res = await window.poetoolkit.pobSaveBuild(doc, options);
      set((state) => applyPobEdit(state, res, seq));
      if (res.warnings?.length) {
        get().showToast(res.warnings[0], 'warn');
        return false;
      }
      return true;
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to save build.'), 'warn');
      await resyncPobBuild(seq, doc.id);
      return null;
    } finally {
      pobEditsInFlight--;
      set(endPobAction);
    }
  },

  pobSelectBuild: async (id) => {
    const seq = ++pobSwitchSeq;
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobSetActiveBuild(id);
      set(applyPobSwitch(res, seq));
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to switch active build.'), 'warn');
    } finally {
      set(endPobAction);
    }
  },

  pobCloneBuild: async (id, newName) => {
    const seq = ++pobSwitchSeq;
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobCloneBuild(id, newName);
      set(applyPobSwitch(res, seq));
      get().showToast(`Cloned build "${res.doc.name}"`, 'success');
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to clone build.'), 'warn');
    } finally {
      set(endPobAction);
    }
  },

  pobDeleteBuild: async (id) => {
    const seq = ++pobSwitchSeq;
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobDeleteBuild(id);
      set({
        ...(seq === pobSwitchSeq
          ? { pobBuilds: res.builds, pobActiveBuild: res.activeBuild, pobActiveSummary: res.activeSummary }
          : {}),
        pobTreeCompareOverride: null,
      });
      const removedFiles = res.deletedPlannerFiles?.length ?? 0;
      get().showToast(
        removedFiles > 0
          ? `Deleted build and removed ${removedFiles} .build file${removedFiles === 1 ? '' : 's'} from BuildPlanner`
          : 'Deleted saved build',
        'info',
      );
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to delete build.'), 'warn');
    } finally {
      set(endPobAction);
    }
  },

  pobImportBuild: async (params) => {
    const seq = ++pobSwitchSeq;
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobImportBuild(params);
      set(applyPobSwitch(res, seq));
      get().showToast(
        res.warnings?.length
          ? `Imported "${res.doc.name}" (${res.warnings[0]})`
          : `Imported "${res.doc.name}" (Lv ${res.doc.level} ${res.doc.ascendancyName !== 'None' ? res.doc.ascendancyName : res.doc.className})`,
        res.warnings?.length ? 'info' : 'success',
      );
      return true;
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to import PoB build.'), 'warn');
      return false;
    } finally {
      set(endPobAction);
    }
  },

  pobImportBuildFile: async () => {
    const seq = ++pobSwitchSeq;
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobImportBuildFile();
      if (!res) return false;
      set(applyPobSwitch(res, seq));
      get().showToast(
        res.warnings?.length
          ? `Imported "${res.doc.name}" (${res.warnings[0]})`
          : `Imported "${res.doc.name}" from file`,
        res.warnings?.length ? 'info' : 'success',
      );
      return true;
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to import build file.'), 'warn');
      return false;
    } finally {
      set(endPobAction);
    }
  },

  pobImportInGameBuildFile: async () => {
    const seq = ++pobSwitchSeq;
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobImportInGameBuildFile();
      if (!res) return false;
      set(applyPobSwitch(res, seq));
      get().showToast(
        res.warnings?.length
          ? `Imported .build "${res.doc.name}" (${res.warnings[0]})`
          : `Imported in-game .build "${res.doc.name}"`,
        res.warnings?.length ? 'info' : 'success',
      );
      return true;
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to import .build file.'), 'warn');
      return false;
    } finally {
      set(endPobAction);
    }
  },

  pobExportBuild: async (buildId, format, specIndex) => {
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobExportBuild({ buildId, format, specIndex });
      await window.poetoolkit.copyText(res.payload);
      get().showToast(
        format === 'pobbin'
          ? `Uploaded & copied pobb.in link: ${res.payload}`
          : format === 'xml'
            ? 'Copied PoB 2 XML to clipboard'
            : format === 'ingame-json'
              ? res.warnings?.length
                ? `Copied .build JSON (${res.warnings[0]})`
                : 'Copied PoE 2 in-game .build JSON to clipboard'
              : 'Copied PoB 2 share code to clipboard',
        'success',
      );
      return res.payload;
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to export build.'), 'warn');
      return null;
    } finally {
      set(endPobAction);
    }
  },

  pobExportBuildFile: async (buildId) => {
    try {
      const res = await window.poetoolkit.pobExportBuildFile(buildId);
      if (res.ok) {
        get().showToast('Saved PoB 2 XML build file', 'success');
      } else if (!res.cancelled) {
        get().showToast(res.error ?? 'Failed to save XML file.', 'warn');
      }
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to save XML file.'), 'warn');
    }
  },

  pobExportInGameBuildFile: async (buildId, options) => {
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobExportInGameBuildFile({
        buildId,
        specIndex: options?.specIndex,
        snapshotId: options?.snapshotId,
      });
      if (res.ok) {
        get().showToast(
          res.warnings?.length
            ? `Saved .build file (${res.warnings[0]})`
            : 'Saved PoE 2 in-game .build file',
          'success',
        );
      } else if (!res.cancelled) {
        get().showToast(res.error ?? 'Failed to save .build file.', 'warn');
      }
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to save .build file.'), 'warn');
    } finally {
      set(endPobAction);
    }
  },

  pobSyncToBuildPlanner: async (params) => {
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobSyncToBuildPlanner(params);
      const count = res.files.length;
      const summaryLabel =
        count === 1
          ? `Synced "${res.files[0].filename}" to PoE 2 BuildPlanner`
          : `Synced ${count} stage .build files to PoE 2 BuildPlanner`;
      get().showToast(
        res.warnings.length > 0 ? `${summaryLabel} (${res.warnings[0]})` : summaryLabel,
        'success',
      );
      return res;
    } catch (err) {
      get().showToast(errorMessage(err, 'Failed to sync to PoE 2 BuildPlanner.'), 'warn');
      return null;
    } finally {
      set(endPobAction);
    }
  },

  pobCalculateBuild: async (buildId) => {
    set(beginPobAction);
    try {
      const res = await window.poetoolkit.pobCalculateBuild(buildId);
      if (get().pobActiveBuild?.id === res.buildId) {
        set({ pobActiveSummary: res.summary });
      }
    } catch (err) {
      get().showToast(errorMessage(err, 'Calculation failed.'), 'warn');
    } finally {
      set(endPobAction);
    }
  },

  pobEquipItem: async (params) => {
    set(beginPobAction);
    try {
      const ok = await runPobMainEdit(
        () => window.poetoolkit.pobEquipItem(params),
        params.buildId,
        'Failed to equip item.',
      );
      if (ok) get().showToast(`Equipped item to ${params.slot}`, 'success');
      return ok;
    } finally {
      set(endPobAction);
    }
  },

  pobEquipClipboardItem: async (slot) => {
    set(beginPobAction);
    try {
      const buildId = get().pobActiveBuild?.id;
      const ok = await runPobMainEdit(
        () => window.poetoolkit.pobEquipClipboardItem({ buildId, slot }),
        buildId,
        'Unable to equip clipboard item.',
      );
      if (ok) {
        get().showToast(
          slot ? `Equipped clipboard item into ${slot}` : 'Equipped clipboard item into build',
          'success',
        );
      }
    } finally {
      set(endPobAction);
    }
  },

  pobUpdatePassives: (params) =>
    runPobMainEdit(
      () => window.poetoolkit.pobUpdatePassives(params),
      params.buildId,
      'Failed to update passives.',
    ),

  pobEditPassiveTree: (buildId, edit) => {
    const current = get().pobActiveBuild;
    let specIndex: number | undefined;
    if (current && current.id === buildId) {
      // Optimistic: apply the same pure edit Main applies, so the tree updates instantly.
      const specIdx = Math.max(0, Math.min(current.activeSpecIndex, current.treeSpecs.length - 1));
      specIndex = specIdx;
      const spec = current.treeSpecs[specIdx];
      if (spec) {
        const nextSpecs = current.treeSpecs.map((s, i) => (i === specIdx ? applyPobPassiveTreeEdit(s, edit) : s));
        set({ pobActiveBuild: { ...current, treeSpecs: nextSpecs } });
      }
    }
    return get().pobUpdatePassives({ buildId, specIndex, edit });
  },

  pobCheckRuntimeUpdate: async () => {
    try {
      const status = await window.poetoolkit.pobCheckRuntimeUpdate();
      set({ pobRuntimeStatus: status });
      if (status.updateStatus === 'update-available') {
        get().showToast(`Upstream PathOfBuilding-PoE2 v${status.latestVersion} available!`, 'success');
      } else if (status.updateStatus === 'up-to-date') {
        get().showToast(`PoB-PoE2 runtime v${status.activeVersion} is up to date.`, 'info');
      } else if (status.updateStatus === 'error') {
        get().showToast(status.error ?? 'PoB runtime update check failed.', 'warn');
      }
    } catch (err) {
      get().showToast(errorMessage(err, 'PoB update check failed.'), 'warn');
    }
  },

  pobInstallRuntimeUpdate: async () => {
    try {
      const status = await window.poetoolkit.pobInstallRuntimeUpdate();
      set((state) => ({
        pobRuntimeStatus: status,
        pobTreeGraph: status.updateStatus === 'ready' ? null : state.pobTreeGraph,
        pobTreeError: status.updateStatus === 'ready' ? null : state.pobTreeError,
      }));
      if (status.updateStatus === 'ready') {
        // Installing a release on purpose ends a pin, so automatic updates resume.
        if (selectPluginConfig(get().plugins, POB_PLUGIN).pinnedRuntimeVersion) {
          await get().updatePluginConfig(POB_PLUGIN.manifest.id, { pinnedRuntimeVersion: '' });
        }
        get().showToast(
          `Updated & verified PathOfBuilding-PoE2 v${status.activeVersion}!`,
          'success',
        );
      } else if (status.updateStatus === 'error') {
        get().showToast(status.error ?? 'PoB runtime update failed.', 'warn');
      }
    } catch (err) {
      get().showToast(errorMessage(err, 'PoB runtime update failed.'), 'warn');
    }
  },

  pobRollbackRuntime: async (version) => {
    try {
      const status = await window.poetoolkit.pobRollbackRuntime(version);
      set((state) => ({
        pobRuntimeStatus: status,
        pobTreeGraph: status.updateStatus === 'ready' ? null : state.pobTreeGraph,
        pobTreeError: status.updateStatus === 'ready' ? null : state.pobTreeError,
      }));
      if (status.updateStatus === 'ready') {
        // A manual switch pins the version, so automatic installs do not undo it.
        await get().updatePluginConfig(POB_PLUGIN.manifest.id, { pinnedRuntimeVersion: version });
        get().showToast(
          `Switched PoB runtime to v${status.activeVersion} and pinned it (unpin in Settings to resume automatic updates)`,
          'info',
        );
      } else if (status.updateStatus === 'error') {
        get().showToast(status.error ?? 'Rollback failed.', 'warn');
      }
    } catch (err) {
      get().showToast(errorMessage(err, 'Rollback failed.'), 'warn');
    }
  },
}));
