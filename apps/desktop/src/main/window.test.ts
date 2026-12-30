import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrowserWindow, resetElectronMock } from './testing/electron-mock.js';
import { createMainWindow } from './window.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));

beforeEach(() => {
  resetElectronMock();
  vi.stubEnv('ELECTRON_RENDERER_URL', '');
});
afterEach(() => vi.unstubAllEnvs());

const log = vi.fn();

/** Opens the window and returns whether it lets the page navigate to `url`. */
function navigates(url: string): boolean {
  createMainWindow({ log });
  const preventDefault = vi.fn();
  BrowserWindow.created.at(-1)!.webContents.listeners.get('will-navigate')!({ preventDefault }, url);
  return preventDefault.mock.calls.length === 0;
}

it('lets the packaged window navigate only to its own page', () => {
  const index = pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
  expect(navigates(index)).toBe(true);
  expect(navigates(`${index}?a=1#settings`)).toBe(true);
  expect(navigates(index.replace('index.html', '%69ndex.html'))).toBe(true);

  expect(navigates(index.replace('index.html', 'other.html'))).toBe(false);
  expect(navigates(index.replace('file://', 'file://host'))).toBe(false);
  expect(navigates('file:///Users/exile/Downloads/evil.html')).toBe(false);
  expect(navigates('file:///%E0%A4%A')).toBe(false);
  expect(navigates('https://example.com/')).toBe(false);
  expect(JSON.stringify(log.mock.calls)).not.toContain('exile');
});

it('compares the dev server by origin, not by prefix', () => {
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173');
  expect(navigates('http://localhost:5173/index.html')).toBe(true);
  expect(navigates('http://localhost:5173.evil.example/')).toBe(false);
});

it('runs the renderer in the Chromium sandbox', () => {
  createMainWindow({ log });
  expect(BrowserWindow.created[0].options.webPreferences).toMatchObject({
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
  });
});
