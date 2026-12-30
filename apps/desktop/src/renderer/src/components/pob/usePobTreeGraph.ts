import { useEffect, useRef, useState } from 'react';
import type { PobTreeGraph, PobTreeSpec } from '@poetoolkit/core';
import { pobTreeGraphFor, wantedPobTreeVersion } from '../../store/pob-state.js';
import { useToolkitStore } from '../../store/useToolkitStore.js';
import { errorMessage } from '../../lib/utils.js';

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

/**
 * Passive tree graph of one version, for a view that compares stages. The version can differ from
 * that of the stage on screen, so such a graph stays out of the store. A failed load is tried again
 * when another version was shown in between, or when the runtime changes.
 *
 * @param treeVersion - Tree version to load, `''` for the runtime's latest tree.
 * @returns The graph (`null` until it is loaded), whether it is loading, and the error of a failed load.
 */
export function usePobTreeGraphOfVersion(treeVersion: string): {
  graph: PobTreeGraph | null;
  loading: boolean;
  error: string | null;
} {
  const state = useToolkitStore();
  const [own, setOwn] = useState<{ key: string; graph: PobTreeGraph | null; error: string | null } | null>(null);
  const shared = pobTreeGraphFor(state, treeVersion);
  // The panel already loads the version of the stage on screen.
  const isShared = treeVersion === wantedPobTreeVersion(state);
  // An install can replace the runtime without changing its version, so installs are counted too.
  const { activeVersion, updateStatus } = state.pobRuntimeStatus;
  const [installs, setInstalls] = useState(0);
  const lastStatus = useRef(updateStatus);
  useEffect(() => {
    if (updateStatus === 'ready' && lastStatus.current !== 'ready') setInstalls((n) => n + 1);
    lastStatus.current = updateStatus;
  }, [updateStatus]);
  useEffect(() => () => setOwn((last) => (last?.error ? null : last)), [treeVersion]);
  const key = `${activeVersion}:${installs}:${treeVersion}`;
  const needsLoad = !shared && !isShared && own?.key !== key;

  useEffect(() => {
    if (!needsLoad) return;
    let cancelled = false;
    void window.poetoolkit.pobGetTreeGraph(treeVersion || undefined).then(
      (graph) => {
        if (!cancelled) setOwn({ key, graph, error: null });
      },
      (err: unknown) => {
        if (!cancelled) {
          setOwn({ key, graph: null, error: errorMessage(err, 'Unable to load PoE 2 passive tree data.') });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, needsLoad, treeVersion]);

  if (shared || isShared) return { graph: shared, loading: !shared && state.pobTreeLoading, error: null };
  const loaded = own?.key === key ? own : null;
  return { graph: loaded?.graph ?? null, loading: !loaded, error: loaded?.error ?? null };
}
