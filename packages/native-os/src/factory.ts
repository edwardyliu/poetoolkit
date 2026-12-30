/**
 * Chooses the adapter bundle for the current operating system.
 *
 * @module
 */
import { IncrementalClientLogWatcher } from './client-log-watcher.js';
import type { INativeOSBridge, PlatformId } from './interfaces.js';
import {
  BasicGlobalShortcutInputAdapter,
  CompanionOnlyOverlayAdapter,
  FuturePlatformPaths,
  PortableBrowserLauncherAdapter,
} from './stubs/future-platforms.js';
import { WindowsBrowserLauncherAdapter } from './windows/browser-adapter.js';
import { WindowsInputHookAdapter } from './windows/input-adapter.js';
import { WindowsOverlayWindowAdapter } from './windows/overlay-adapter.js';
import { WindowsPlatformPaths } from './windows/paths.js';

/** Narrows `process.platform` to a {@link PlatformId}. */
export function detectPlatform(): PlatformId {
  if (process.platform === 'win32') return 'win32';
  if (process.platform === 'linux') return 'linux';
  if (process.platform === 'darwin') return 'darwin';
  return 'other';
}

/** Host-provided settings for {@link createNativeOSBridge}. */
export interface NativeOSBridgeOptions {
  /** The user's Documents folder as reported by the OS (used on Windows to find the game's files). */
  documentsDir?: string;
}

/**
 * Factory creating the OS-specific adapter bundle behind a single OS-agnostic interface.
 * v1.0 ships a full Windows implementation; Linux & macOS resolve cleanly to portable
 * companion adapters so future native drivers plug in without changing app code.
 *
 * @param platformOverride - Platform to create the bridge for (default: the current one).
 * @param options - Host-provided settings.
 */
export function createNativeOSBridge(
  platformOverride?: PlatformId,
  options: NativeOSBridgeOptions = {},
): INativeOSBridge {
  const platform = platformOverride ?? detectPlatform();
  const gameLog = new IncrementalClientLogWatcher();

  if (platform === 'win32') {
    const paths = new WindowsPlatformPaths(options.documentsDir);
    const overlay = new WindowsOverlayWindowAdapter();
    const input = new WindowsInputHookAdapter();
    const browser = new WindowsBrowserLauncherAdapter();
    return {
      platform,
      paths,
      overlay,
      input,
      gameLog,
      browser,
      dispose() {
        gameLog.stop();
        input.dispose();
        overlay.dispose();
      },
    };
  }

  const paths = new FuturePlatformPaths(platform);
  const overlay = new CompanionOnlyOverlayAdapter(platform);
  const input = new BasicGlobalShortcutInputAdapter();
  const browser = new PortableBrowserLauncherAdapter();
  return {
    platform,
    paths,
    overlay,
    input,
    gameLog,
    browser,
    dispose() {
      gameLog.stop();
      input.dispose();
      overlay.dispose();
    },
  };
}
