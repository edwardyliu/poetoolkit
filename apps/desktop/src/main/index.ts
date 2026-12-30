/**
 * Electron Main entry point: starts {@link bootstrap} when Electron is ready (unless another copy
 * is already running) and releases the long-lived resources on shutdown.
 *
 * The Main process is split into focused modules that all receive one explicit `MainContext`
 * (`context.ts`): `bootstrap.ts` (startup order), `ipc/` (one `register…Handlers(ctx)` per channel
 * area), `services/` (economy, leagues, stash, account, startup tasks), `hotkeys.ts`, `tray.ts`,
 * `bridge-events.ts`, `window.ts`, `settings-migrations.ts`, and `diagnostics.ts`.
 *
 * @module
 */
import { app, dialog, protocol } from 'electron';
import { bootstrap, releaseMainResources, type MainResources } from './bootstrap.js';
import { POB_ASSET_SCHEME_PRIVILEGES } from './pob/asset-protocol.js';
import { acquireSingleInstanceLock, isIsolatedRun } from './single-instance.js';

const resources: MainResources = {};

// Custom schemes must be registered before the app is ready.
protocol.registerSchemesAsPrivileged([POB_ASSET_SCHEME_PRIVILEGES]);

function handleStartupFailure(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  try {
    releaseMainResources(resources);
  } catch {
    // Still report the failure and exit
  }
  if (isIsolatedRun()) {
    console.error('PoEToolkit failed to start:', err);
  } else {
    dialog.showErrorBox('PoEToolkit could not start', message);
  }
  app.exit(1);
}

if (acquireSingleInstanceLock()) {
  app.on('second-instance', () => resources.showWindow?.());
  app
    .whenReady()
    .then(() => bootstrap(resources))
    .catch(handleStartupFailure);
} else {
  app.quit();
}

app.on('window-all-closed', () => {
  resources.debug?.logger.log('info', 'APP', 'window-all-closed');
  // On macOS too: nothing recreates the window. `will-quit` below releases the resources.
  app.quit();
});

app.on('will-quit', () => {
  resources.debug?.logger.log('info', 'APP', 'will-quit');
  releaseMainResources(resources);
});
