/**
 * Guard for file paths that come from the renderer.
 *
 * @module
 */

/**
 * Whether a path names a network share or a Windows device (`\\server\share`, `//server/share`,
 * `\\?\...`, `\\.\...`). Opening a share can make Windows send the user's credentials to that
 * server, so Main accepts a new path of this kind only from a native file picker.
 *
 * @param value - A value sent by the renderer.
 * @returns `true` for a string that starts with two slashes or backslashes.
 */
export function isNetworkOrDevicePath(value: unknown): boolean {
  return typeof value === 'string' && /^\s*[\\/]{2}/.test(value);
}
