/**
 * Runs components with working state and effects in the node test environment, where there is no
 * DOM to give `react-dom`. Test files replace React's hooks with {@link hooks} through `vi.mock`,
 * mount a component, and drive the props of the elements it renders.
 *
 * @module
 */
import type { ReactNode } from 'react';

type Cleanup = (() => void) | undefined;
type Props = Record<string, unknown> & { children?: ReactNode };
type EventProps = Record<string, (event: unknown) => void>;
interface ElementLike { type: unknown; props: Props; key?: string | null }
interface HostNode { type: unknown; props: Props; children: Array<HostNode | string> }
type Cell = any;

const FRAGMENT = Symbol.for('react.fragment');
let cells: Cell[] = [];
let cursor = 0;
let dirty = false;
let effects: Array<() => void> = [];
const mounted = new Set<() => void>();

const changed = (a?: readonly unknown[], b?: readonly unknown[]) =>
  !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
const nextCell = (create: () => Cell): Cell => (cells[cursor++] ??= create());

function useMemo<T>(create: () => T, deps?: readonly unknown[]): T {
  const cell = nextCell(() => ({}));
  if (changed(cell.deps, deps)) Object.assign(cell, { deps, value: create() });
  return cell.value as T;
}

function useEffect(run: () => void | (() => void), deps?: readonly unknown[]): void {
  const cell = nextCell(() => ({}));
  if (!changed(cell.deps, deps)) return;
  cell.deps = deps;
  effects.push(() => {
    (cell.cleanup as Cleanup)?.();
    cell.cleanup = run() || undefined;
  });
}

/** Replacements for the React hooks the panels use. */
export const hooks = {
  useMemo,
  useEffect,
  useLayoutEffect: useEffect,
  useContext: (context: { _currentValue: unknown }) => context._currentValue,
  useCallback: <T>(fn: T, deps?: readonly unknown[]) => useMemo(() => fn, deps),
  useRef: (initial: unknown) => nextCell(() => ({ current: initial })),
  useState: (initial: unknown) => {
    const cell = nextCell(() => {
      const created: Cell = { value: typeof initial === 'function' ? initial() : initial };
      created.set = (next: unknown) => {
        const value = typeof next === 'function' ? next(created.value) : next;
        if (Object.is(value, created.value)) return;
        created.value = value;
        dirty = true;
      };
      return created;
    });
    return [cell.value, cell.set];
  },
};

/**
 * Mounts `element` and returns helpers that find rendered elements by label or text.
 *
 * @param element - What to mount.
 * @param refs - Stand-ins for DOM nodes by tag name, given to the `ref` of each such element.
 */
export function mount(element: ReactNode, refs: Record<string, unknown> = {}) {
  const instances = new Map<string, Cell[]>();
  let live = new Set<string>();
  let root: Array<HostNode | string> = [];

  const render = (node: unknown, path: string): Array<HostNode | string> => {
    if (node === null || node === undefined || typeof node === 'boolean') return [];
    if (typeof node === 'string' || typeof node === 'number') return [String(node)];
    if (Array.isArray(node)) {
      return node.flatMap((child, i) => render(child, `${path}/${(child as ElementLike | null)?.key ?? i}`));
    }
    const { type, props } = node as ElementLike;
    if (type === FRAGMENT) return render(props.children, `${path}/f`);
    if (typeof type === 'string' && type in refs && props.ref) {
      (props.ref as { current: unknown }).current = refs[type];
    }
    if (typeof type !== 'function') return [{ type, props, children: render(props.children, path) }];
    const own = `${path}/${type.name}`;
    if (type.prototype?.isReactComponent) {
      return render(new (type as new (p: Props) => { render(): unknown })(props).render(), own);
    }
    live.add(own);
    if (!instances.has(own)) instances.set(own, []);
    cells = instances.get(own)!;
    cursor = 0;
    return render(type(props), own);
  };
  const drop = (path: string) => {
    for (const cell of instances.get(path) ?? []) (cell.cleanup as Cleanup)?.();
    instances.delete(path);
  };
  const flush = () => {
    for (let i = 0; i < 50; i++) {
      dirty = false;
      live = new Set();
      root = render(element, '');
      [...instances.keys()].filter((path) => !live.has(path)).forEach(drop);
      effects.splice(0).forEach((run) => run());
      if (!dirty) return;
    }
    throw new Error('Component never settled');
  };
  const textOf = (node: HostNode | string): string =>
    typeof node === 'string' ? node : node.children.map(textOf).join('');
  const all = (nodes = root): HostNode[] =>
    nodes.flatMap((node) => (typeof node === 'string' ? [] : [node, ...all(node.children)]));
  const query = (name: string) => {
    flush();
    const matches = all().filter(
      (n) => ['button', 'input', 'select', 'textarea'].includes(String(n.type)) &&
        [n.props['aria-label'], n.props.title, textOf(n).trim()].includes(name),
    );
    return matches[0];
  };
  const get = (name: string) => {
    const node = query(name);
    if (!node) throw new Error(`No control named "${name}"`);
    return node;
  };
  const fire = (name: string, handler: string, target: Record<string, unknown> = {}) => {
    const node = get(name);
    const el = { value: node.props.value, ...target };
    (node.props as EventProps)[handler]({ target: el, currentTarget: el, stopPropagation() {}, preventDefault() {} });
    flush();
  };

  const unmount = () => {
    [...instances.keys()].forEach(drop);
    mounted.delete(unmount);
  };
  mounted.add(unmount);

  flush();
  return {
    query,
    get,
    /** All text on screen. */
    text: () => (flush(), root.map(textOf).join('')),
    /** Every rendered element, in document order. */
    all: () => (flush(), all()),
    click: (name: string) => fire(name, 'onClick'),
    change: (name: string, target: Record<string, unknown>) => fire(name, 'onChange', target),
    blur: (name: string) => fire(name, 'onBlur'),
    /** Lets pending promises finish, then re-renders. */
    settle: async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
    },
    unmount,
  };
}

/** Unmounts everything still mounted. Call after each test, so no timer outlives its test. */
export function unmountAll(): void {
  for (const unmount of [...mounted]) unmount();
}
