/**
 * Pure helpers over the PoB slice of the toolkit store: how many build actions are running.
 *
 * @module
 */
import type { ToolkitState } from './useToolkitStore.js';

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
