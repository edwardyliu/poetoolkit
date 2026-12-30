# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :---: |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a Vulnerability

If you discover a security issue, privacy leak, Electron sandbox bypass, or unsafe update/plugin behavior in **PoEToolkit**:

1. **Do not** open a public GitHub issue with exploit details.
2. Report it privately using **[GitHub Security Advisories](https://github.com/edwardyliu/poetoolkit/security/advisories/new)** ("Report a vulnerability" under the repository's **Security** tab).
3. Include:
   - Affected version and OS
   - Clear reproduction steps or proof-of-concept
   - Expected vs. actual security impact

We aim to acknowledge reports within **72 hours** and issue a patched release promptly upon confirmation.

## Security & Privacy Guarantees

PoEToolkit enforces the following defensive boundaries by design:

- **Zero Telemetry & Local-First Persistence**: All settings, plugin configs, UI drafts, and API/stash caches stay strictly local in SQLite (`<userData>/poetoolkit.sqlite`), with a readable copy of the settings in `<userData>/poetoolkit-settings.json`. Nothing is uploaded to third-party analytics servers.
- **Credential & Secret Redaction**: Structured debug logs are on in development and off in packaged/portable releases (`app.isPackaged === true`) unless you opt in with `POETOOLKIT_DEBUG=1`, `--debug` or `--debug-logs`. Whenever logging is on, `sanitizeDebugMeta()` redacts fields whose names contain cookie, authorization, token, password, secret, API key, or `POESESSID`.
- **Electron Renderer Hardening**:
  - `contextIsolation: true`, `nodeIntegration: false`, `webSecurity: true`, and Chromium's `sandbox: true`
  - Strict packaged Content-Security-Policy (`default-src 'self'`, no remote script execution)
  - `setWindowOpenHandler` and `will-navigate` block untrusted popups and external window navigations
  - External URL opening validates strict `https:` / `http:` protocols (`isAllowedWebUrl()`)
- **Verified Auto-Updates**:
  - Update downloads strictly require `https:` URLs hosted on official `github.com` or `*.githubusercontent.com` domains
  - Download target filenames are sanitized with path-traversal containment checks
  - Downloaded binaries are verified against `SHA256SUMS.txt` before execution. This catches damaged downloads. It does **not** prove who made the release, because the checksums come from the same release, and the Windows and macOS builds are not signed by a verified publisher
- **Path of Building Runtime** (the `pob` plugin runs upstream Lua code, not only data):
  - The app includes a pinned copy whose SHA-256 is checked before it is extracted. Newer versions come from the latest GitHub release of the repository set as the plugin's `upstreamRepo` (default `PathOfBuildingCommunity/PathOfBuilding-PoE2`). Updates install only when you ask, unless you turn on automatic installs
  - Downloads require `https:` and official GitHub hosts. Extracted files are checked against the SHA-1 list in the release's own `manifest.xml`. This catches damaged or incomplete downloads. It does **not** prove who made the release, because the list comes from the same archive. Only set `upstreamRepo` to a repository you trust
  - The Lua code runs in a WebAssembly VM inside a worker thread with timeouts. The worker's memory limit covers only its JavaScript heap, not the memory that Lua code uses, so a faulty or hostile runtime can use a lot of memory until a timeout stops it. The Lua code is given no functions for network access, starting programs, or writing files, and can only read files inside its runtime folder. The worker shares the app's process, so this is not an operating system sandbox
  - **Upload to pobb.in** sends the build to that public site. It happens only when you choose it
- **Plugin Fault Isolation**:
  - Every plugin's configuration is validated through a Zod schema before persisting
  - Every plugin UI surface (panel, HUD widget, Settings tab) is wrapped in a React `<PluginErrorBoundary>` so a broken plugin cannot crash the host application
- **Grinding Gear Games (GGG) Terms of Service Compliance**:
  - Zero process memory reading (`ReadProcessMemory`), DLL injection, pixel/OCR scraping, or multi-action macros
  - Every chat command passes `validateSingleActionChatCommand()`
  - Zero Cloudflare or CAPTCHA bypasses; browser authentication is strictly manual inside a visible login window
