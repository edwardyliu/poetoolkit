import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as electron from 'electron';
import { bootstrap, releaseMainResources, type MainResources } from './bootstrap.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));
const { app, dialog } = electron as unknown as typeof import('./testing/electron-mock.js');

vi.mock('./bootstrap.js', () => ({ bootstrap: vi.fn(async () => {}), releaseMainResources: vi.fn() }));

beforeEach(() => {
  // index.ts runs on import. Mocked modules survive the reset, so the imports below stay valid.
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv('POETOOLKIT_SMOKE_TEST', '');
  vi.stubEnv('POETOOLKIT_CAPTURE_DIR', '');
});
afterEach(() => vi.unstubAllEnvs());

it('starts once and shows the window when a second copy is launched', async () => {
  const showWindow = vi.fn();
  let resources: MainResources = {};
  vi.mocked(bootstrap).mockImplementationOnce(async (r) => {
    resources = r;
  });
  await import('./index.js');
  await vi.waitFor(() => expect(bootstrap).toHaveBeenCalledTimes(1));

  const onSecondInstance = app.on.mock.calls.find(([event]) => event === 'second-instance')![1];
  onSecondInstance(); // The window may not exist yet
  resources.showWindow = showWindow;
  onSecondInstance();
  expect(showWindow).toHaveBeenCalledTimes(1);
});

it('quits without starting when another copy holds the lock', async () => {
  app.requestSingleInstanceLock.mockReturnValueOnce(false);
  await import('./index.js');
  await Promise.resolve();
  expect(app.quit).toHaveBeenCalledTimes(1);
  expect(bootstrap).not.toHaveBeenCalled();
});

it('quits when the last window closes, on macOS too, and releases the resources once', async () => {
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
  await import('./index.js');
  const emit = (name: string) => app.on.mock.calls.find(([event]) => event === name)![1]();
  app.quit.mockImplementationOnce(() => emit('will-quit'));
  emit('window-all-closed');
  expect(app.quit).toHaveBeenCalledTimes(1);
  expect(releaseMainResources).toHaveBeenCalledTimes(1);
  platform.mockRestore();
});

it('reports a startup failure and exits with an error code', async () => {
  vi.mocked(bootstrap).mockRejectedValueOnce(new Error('database is locked'));
  await import('./index.js');
  await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(1));
  expect(dialog.showErrorBox).toHaveBeenCalledWith('PoEToolkit could not start', 'database is locked');
});

it('neither locks nor opens a dialog in a smoke-test run', async () => {
  vi.stubEnv('POETOOLKIT_SMOKE_TEST', '1');
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(bootstrap).mockRejectedValueOnce(new Error('boom'));
  await import('./index.js');
  await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(1));
  expect(app.requestSingleInstanceLock).not.toHaveBeenCalled();
  expect(dialog.showErrorBox).not.toHaveBeenCalled();
  expect(consoleError).toHaveBeenCalled();
  consoleError.mockRestore();
});
