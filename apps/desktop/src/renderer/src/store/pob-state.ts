/**
 * Pure helpers over the PoB slice of the toolkit store: which passive tree the views need, and
 * how many build actions are running.
 *
 * @module
 */
import { POB_PLUGIN, type PobTreeGraph } from '@poetoolkit/core';
import type { ToolkitState } from './useToolkitStore.js';

/**
 * Tree version of the stage on screen: the one a migration diff shows in the open tree overlay,
 * else the active stage. The store holds one tree graph, so every view loads this version; views
 * that asked for their own would replace each other's graph forever.
 *
 * @param state - The toolkit store state.
 * @returns The version, or `''` (the runtime's latest tree) when there is no build or it names none.
 */
export function wantedPobTreeVersion(
  state: Pick<ToolkitState, 'pobActiveBuild' | 'pobTreeCompareOverride' | 'fullViewportOverlayPluginId'>,
): string {
  const build = state.pobActiveBuild;
  if (!build) return '';
  const overlayOpen = state.fullViewportOverlayPluginId === POB_PLUGIN.manifest.id;
  const diffIndex = overlayOpen ? state.pobTreeCompareOverride?.specIndex : undefined;
  return (build.treeSpecs[diffIndex ?? build.activeSpecIndex] ?? build.treeSpecs[0])?.treeVersion ?? '';
}

/**
 * The loaded tree graph if it is the one for `treeVersion`. Main answers an unknown version with
 * its latest tree, so the version that was asked for counts as well as the graph's own.
 *
 * @param state - The toolkit store state.
 * @param treeVersion - Tree version of the stage to draw.
 * @returns The graph, or `null` when it is missing or belongs to another version.
 */
export function pobTreeGraphFor(
  state: Pick<ToolkitState, 'pobTreeGraph' | 'pobTreeVersion'>,
  treeVersion: string,
): PobTreeGraph | null {
  const graph = state.pobTreeGraph;
  return graph && (graph.version === treeVersion || state.pobTreeVersion === treeVersion) ? graph : null;
}

/**
 * Store update for the start of a PoB build action. Pair it with {@link endPobAction} in `finally`.
 *
 * @param state - The toolkit store state.
 * @returns The changed fields.
 */
export function beginPobAction(
  state: Pick<ToolkitState, 'pobActionsRunning'>,
): Pick<ToolkitState, 'pobActionsRunning' | 'pobBusy'> {
  return { pobActionsRunning: state.pobActionsRunning + 1, pobBusy: true };
}

/**
 * Store update for the end of a PoB build action. `pobBusy` stays `true` while another one runs.
 *
 * @param state - The toolkit store state.
 * @returns The changed fields.
 */
export function endPobAction(
  state: Pick<ToolkitState, 'pobActionsRunning'>,
): Pick<ToolkitState, 'pobActionsRunning' | 'pobBusy'> {
  const pobActionsRunning = Math.max(0, state.pobActionsRunning - 1);
  return { pobActionsRunning, pobBusy: pobActionsRunning > 0 };
}
