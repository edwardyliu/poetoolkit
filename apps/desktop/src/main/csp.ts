/**
 * The Content-Security-Policy of the packaged renderer: sent as a response header by
 * `bootstrap.ts` and written into the built `index.html` by `electron.vite.config.ts`.
 *
 * @module
 */

/** Allows only the app's own scripts, plus HTTPS images and the `pob-asset:` tree artwork. */
export const PACKAGED_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: pob-asset:; connect-src 'self' pob-asset:; object-src 'none'; base-uri 'self';";
