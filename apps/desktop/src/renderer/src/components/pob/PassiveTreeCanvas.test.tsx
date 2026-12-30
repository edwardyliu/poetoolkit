import React from 'react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { mount, unmountAll } from '../../testing/mount.js';
import { PassiveTreeCanvas } from './PassiveTreeCanvas.js';

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...(await import('../../testing/mount.js')).hooks,
}));

beforeAll(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('window', { devicePixelRatio: 1 });
});
afterEach(unmountAll);
afterAll(() => vi.unstubAllGlobals());

const graph = {
  version: '1_0', runtimeVersion: '1', bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 },
  classes: [], nodes: [], edges: [],
} as never;

it('zooms towards the cursor and keeps the wheel from scrolling the panel', () => {
  const wheel = new Map<unknown, unknown>();
  const translate = vi.fn();
  const scale = vi.fn();
  const context = new Proxy({ translate, scale }, { get: (t, key) => Reflect.get(t, key) ?? vi.fn() });
  const canvas = {
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener: (_type: string, fn: unknown, options: unknown) => wheel.set(fn, options),
    removeEventListener: (_type: string, fn: unknown) => wheel.delete(fn),
  };
  const view = mount(
    <PassiveTreeCanvas graph={graph} allocatedNodes={[]} plannedNodes={[]} rootNodeIds={[]} />,
    { canvas },
  );
  expect(view.all().find((n) => n.type === 'canvas')!.props['aria-label']).toBe('Passive skill tree');
  expect([...wheel.values()]).toEqual([{ passive: false }]);

  // The view starts centred on 0,0 at zoom 0.045 on an 800 x 500 canvas; the cursor is 100 px right of centre.
  const [onWheel] = wheel.keys() as MapIterator<(ev: unknown) => void>;
  const preventDefault = vi.fn();
  // Both events arrive before the next render.
  for (let i = 0; i < 2; i++) onWheel({ clientX: 500, clientY: 250, deltaY: -1, preventDefault });
  view.text();
  expect(preventDefault).toHaveBeenCalledTimes(2);
  const zoom = scale.mock.lastCall![0];
  const [cameraX] = translate.mock.lastCall!;
  expect(zoom).toBeCloseTo(0.045 * 1.18 ** 2);
  expect(-cameraX + 100 / zoom).toBeCloseTo(100 / 0.045);

  view.unmount();
  expect(wheel.size).toBe(0);
});

it('edits the tree on a click, not when a press from elsewhere is released over a node', () => {
  const node = { id: 2, name: 'Node', kind: 'normal', x: 0, y: 0, stats: [], neighbors: [] };
  const canvas = {
    getContext: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  const onEditTree = vi.fn();
  const view = mount(
    <PassiveTreeCanvas
      graph={{ ...(graph as object), nodes: [node] } as never}
      allocatedNodes={[]} plannedNodes={[]} rootNodeIds={[]} onEditTree={onEditTree}
    />,
    { canvas },
  );
  const fire = (handler: string) => {
    const { props } = view.all().find((n) => n.type === 'canvas')!;
    (props[handler] as (ev: unknown) => void)({ button: 0, clientX: 400, clientY: 250 });
  };
  fire('onMouseMove');
  fire('onMouseUp');
  expect(onEditTree).not.toHaveBeenCalled();
  fire('onMouseDown');
  fire('onMouseUp');
  expect(onEditTree).toHaveBeenCalledExactlyOnceWith({ allocate: [2] });
});
