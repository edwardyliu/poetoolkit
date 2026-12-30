/**
 * The single-instance lock: a second copy would install a second keyboard hook and overwrite the
 * first copy's settings.
 *
 * @module
 */
import { app } from 'electron';

/** Whether this is a self-exiting smoke-test or screenshot run with its own temporary user data. */
export function isIsolatedRun(): boolean {
  return process.env.POETOOLKIT_SMOKE_TEST === '1' || Boolean(process.env.POETOOLKIT_CAPTURE_DIR);
}

/**
 * Claims the single-instance lock. Isolated runs do not take part.
 *
 * @returns `false` when another copy is already running and this one must quit.
 */
export function acquireSingleInstanceLock(): boolean {
  return isIsolatedRun() || app.requestSingleInstanceLock();
}

/**
 * Gives up the lock so that a new copy started by this one (after an update) can run while this
 * one is still quitting. Call it right before starting the new copy. If that fails, call
 * {@link acquireSingleInstanceLock} again.
 */
export function releaseSingleInstanceLock(): void {
  app.releaseSingleInstanceLock();
}
