import path from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { Plugin } from 'vite';
import { PACKAGED_CSP } from './src/main/csp.js';

/** Puts the packaged CSP into the built index.html, so it does not depend on the header hook alone. */
const cspMetaTag: Plugin = {
  name: 'poetoolkit-csp-meta-tag',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: PACKAGED_CSP },
      injectTo: 'head-prepend',
    },
  ],
};

export default defineConfig({
  main: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@poetoolkit/core', '@poetoolkit/native-os', 'rainsi-lua'],
      }),
    ],
    build: {
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, 'src/main/index.ts'),
          'pob-worker': path.resolve(__dirname, 'src/main/pob/pob-worker.ts'),
        },
        external: ['electron-overlay-window', 'uiohook-napi'],
      },
    },
  },
  preload: {
    plugins: [
      externalizeDepsPlugin({
        exclude: ['@poetoolkit/core', '@poetoolkit/native-os'],
      }),
    ],
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': path.resolve(__dirname, 'src/renderer/src'),
      },
    },
    plugins: [react(), tailwindcss(), cspMetaTag],
    build: {
      rollupOptions: {
        output: {
          // Zod probes for eval on first use, which the CSP blocks and reports as a console error.
          banner: '(globalThis.__zod_globalConfig ??= {}).jitless = true;',
        },
      },
    },
  },
});
