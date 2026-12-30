import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bootstrap, releaseMainResources, type MainResources } from './bootstrap.js';
import { createDesktopDebugLogger } from './debug-logger.js';
import { app, resetElectronMock, session } from './testing/electron-mock.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));

let userData: string;
beforeEach(() => {
  resetElectronMock();
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'poetoolkit-bootstrap-'));
  app.getPath.mockReturnValue(userData);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

it('denies web permissions and logs no local path before the database opens', async () => {
  const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
  // A directory in place of the database file stops startup at that point.
  fs.mkdirSync(path.join(userData, 'poetoolkit.sqlite'));
  const resources: MainResources = {};
  await expect(bootstrap(resources)).rejects.toThrow(/unable to open/);
  releaseMainResources(resources);

  const logFile = path.join(userData, 'logs', 'dev-debug.log');
  await vi.waitFor(() => expect(fs.readFileSync(logFile, 'utf8')).toContain('bootstrap:start'));
  const lines = consoleLog.mock.calls.join('\n');
  expect(lines).toContain('bootstrap:start');
  expect(lines).toContain('"hasLogFile":true');
  expect(lines).not.toContain(path.basename(userData));

  const callback = vi.fn();
  session.defaultSession.setPermissionRequestHandler.mock.calls[0][0]({}, 'geolocation', callback);
  expect(callback).toHaveBeenCalledWith(false);
  expect(session.defaultSession.setPermissionCheckHandler.mock.calls[0][0]()).toBe(false);
});

it('keeps logging to the console when the log file cannot be written', async () => {
  const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
  const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  // A directory in place of the log file cannot be opened for writing.
  fs.mkdirSync(path.join(userData, 'logs', 'dev-debug.log'), { recursive: true });
  const { logger, close } = createDesktopDebugLogger(userData);
  await vi.waitFor(() => expect(consoleWarn).toHaveBeenCalledTimes(1));
  expect(consoleWarn.mock.calls.join()).not.toContain(path.basename(userData));
  logger.info('APP', 'still-logging');
  expect(consoleLog.mock.calls.join('\n')).toContain('still-logging');
  close();
});
