import React from 'react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createDefaultPluginRegistry } from '@poetoolkit/core';
import { App } from './App.js';
import { useToolkitStore as store } from './store/useToolkitStore.js';
import { mount, unmountAll } from './testing/mount.js';

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  ...(await import('./testing/mount.js')).hooks,
}));
vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children?: React.ReactNode }) => children,
  motion: { div: 'div', button: 'button' },
}));
vi.mock('./store/useToolkitStore.js', async (importOriginal) => {
  const { useToolkitStore } = await importOriginal<typeof import('./store/useToolkitStore.js')>();
  const select = (selector = (state: ReturnType<typeof useToolkitStore.getState>) => state) =>
    selector(useToolkitStore.getState());
  return { useToolkitStore: Object.assign(select, useToolkitStore) };
});

beforeAll(() => {
  vi.stubGlobal('React', React);
  vi.stubGlobal('document', { getElementById: () => null });
  vi.stubGlobal('window', {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(() => {
  unmountAll();
  store.setState(store.getInitialState(), true);
});
afterAll(() => vi.unstubAllGlobals());

it('closes the overlay on a click that starts on the backdrop, not on a drag that ends there', () => {
  const dismissOverlayToGame = vi.fn(async () => undefined);
  store.setState({
    initialized: true,
    initialize: async () => undefined,
    dismissOverlayToGame,
    plugins: createDefaultPluginRegistry().listSnapshots().map((p) => ({ ...p, enabled: false })),
    overlayStatus: { ...store.getState().overlayStatus, gameAttached: true, mode: 'interactive' },
  });
  const root = mount(<App />).all().find((node) => String(node.props.className).includes('bg-transparent'))!
    .props as Record<string, (event: unknown) => void>;
  const backdrop = {};

  root.onPointerDownCapture?.({ target: {}, currentTarget: backdrop });
  root.onClick!({});
  expect(dismissOverlayToGame).not.toHaveBeenCalled();

  root.onPointerDownCapture?.({ target: backdrop, currentTarget: backdrop });
  root.onClick!({});
  expect(dismissOverlayToGame).toHaveBeenCalledTimes(1);
});
