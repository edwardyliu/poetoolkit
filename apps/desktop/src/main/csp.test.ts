import { expect, it } from 'vitest';
import config from '../../electron.vite.config.js';
import { PACKAGED_CSP } from './csp.js';

it('writes the packaged CSP into the built index.html, but not in dev', () => {
  const { renderer } = config as { renderer: { plugins: unknown[] } };
  const plugin = (renderer.plugins.flat(3) as Array<{ name: string; apply?: string; transformIndexHtml?: () => unknown }>).find(
    (p) => p.name === 'poetoolkit-csp-meta-tag',
  );
  expect(plugin?.apply).toBe('build');
  expect(plugin?.transformIndexHtml?.()).toEqual([
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: PACKAGED_CSP },
      injectTo: 'head-prepend',
    },
  ]);
});
