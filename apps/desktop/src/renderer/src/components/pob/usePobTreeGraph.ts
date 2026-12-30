import { useEffect } from 'react';
import type { PobTreeGraph, PobTreeSpec } from '@poetoolkit/core';
import { pobTreeGraphFor, wantedPobTreeVersion } from '../../store/pob-state.js';
import { useToolkitStore } from '../../store/useToolkitStore.js';

/**
 * Passive tree graph for the stage a view shows. While `enabled`, it loads the version the store
 * wants whenever another one (or none) is loaded, also after a load for an earlier build ends.
 * A failed load is not repeated until the wanted version or the runtime changes, or the user retries.
 *
 * @param spec - The stage the view shows.
 * @param enabled - Whether the view needs the graph now.
 * @returns The graph (`null` until the stage's own version is loaded) and the error of a failed load.
 */
export function usePobTreeGraph(
  spec: PobTreeSpec | undefined,
  enabled = true,
): { graph: PobTreeGraph | null; error: string | null } {
  const state = useToolkitStore();
  const { pobTreeLoading, pobLoadTreeGraph } = state;
  const wanted = wantedPobTreeVersion(state);
  const error = state.pobTreeVersion === wanted ? state.pobTreeError : null;
  const needsLoad = enabled && !pobTreeLoading && !error && !pobTreeGraphFor(state, wanted);

  useEffect(() => {
    if (needsLoad) void pobLoadTreeGraph();
  }, [needsLoad, pobLoadTreeGraph, wanted]);

  return { graph: pobTreeGraphFor(state, spec?.treeVersion ?? ''), error };
}
