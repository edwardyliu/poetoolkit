/**
 * PoE account-name detection and the visible `pathofexile.com` sign-in window.
 *
 * Detection is non-interactive and never bypasses Cloudflare or CAPTCHA: it reads the local
 * game config, then the already-authenticated Electron session. When both fail, the user signs
 * in through a visible official window and the account name is captured from that page.
 *
 * @module
 */
import { BrowserWindow, net } from 'electron';
import {
  parseAccountNameFromPoeHtml,
  parseAccountNameFromPoeProfileUrl,
  POETOOLKIT_USER_AGENT,
  type AppSettings,
} from '@poetoolkit/core';
import { detectLocalPoE2AccountName } from '@poetoolkit/native-os';
import { sendToRenderer, type MainContext } from '../context.js';
import type {
  AccountDetectionResult,
  HotkeyTriggeredEvent,
  StashAccountDetectedPayload,
} from '../ipc-contract.js';

/**
 * Saves a detected account name as `stashSearch.accountName` and pushes
 * `event:stashAccountDetected`.
 *
 * @param ctx - Host context.
 * @param accountName - Detected `AccountName#1234`.
 * @param source - Where it was found.
 * @returns The updated settings.
 */
export function saveAndEmitDetectedAccount(
  ctx: MainContext,
  accountName: string,
  source: 'config-ini' | 'poe-session',
): AppSettings {
  const current = ctx.settings.get();
  const next = ctx.settings.update({
    stashSearch: {
      ...current.stashSearch,
      accountName,
    },
  });
  sendToRenderer(ctx, 'event:stashAccountDetected', {
    accountName,
    source,
    settings: next,
  } satisfies StashAccountDetectedPayload);
  return next;
}

/** How long account detection waits for `/my-account`, response body included. */
const MY_ACCOUNT_TIMEOUT_MS = 10_000;

/**
 * Attempts non-interactive PoE 2 account-name detection from:
 *
 * 1. the local `poe2_production_Config.ini` (`[LOGIN] account_name=`), standalone client;
 * 2. the already-authenticated Electron `pathofexile.com` session (`/my-account`), Steam and
 *    standalone.
 *
 * A detected name is saved and announced with {@link saveAndEmitDetectedAccount}.
 *
 * @param ctx - Host context.
 * @returns The account name and its source, or `source: 'login-required'`.
 */
export async function detectPoeAccountSilent(ctx: MainContext): Promise<AccountDetectionResult> {
  const fromIni = detectLocalPoE2AccountName(ctx.nativeBridge.paths.getGameConfigPath());
  if (fromIni) {
    saveAndEmitDetectedAccount(ctx, fromIni, 'config-ini');
    return {
      accountName: fromIni,
      source: 'config-ini',
      detail: 'Detected from poe2_production_Config.ini',
    };
  }

  try {
    const res = await net.fetch('https://www.pathofexile.com/my-account', {
      redirect: 'follow',
      headers: {
        Accept: 'text/html',
        'User-Agent': POETOOLKIT_USER_AGENT,
      },
      signal: AbortSignal.timeout(MY_ACCOUNT_TIMEOUT_MS),
    });
    const fromUrl = parseAccountNameFromPoeProfileUrl(res.url);
    if (fromUrl) {
      saveAndEmitDetectedAccount(ctx, fromUrl, 'poe-session');
      return {
        accountName: fromUrl,
        source: 'poe-session',
        detail: 'Detected from your signed-in pathofexile.com session',
      };
    }
    if (res.ok) {
      const html = await res.text();
      const fromHtml = parseAccountNameFromPoeHtml(html);
      if (fromHtml) {
        saveAndEmitDetectedAccount(ctx, fromHtml, 'poe-session');
        return {
          accountName: fromHtml,
          source: 'poe-session',
          detail: 'Detected from your signed-in pathofexile.com session',
        };
      }
    }
  } catch {
    // Offline, timed out, or Cloudflare challenge -> user can sign in via visible window
  }

  return {
    accountName: null,
    source: 'login-required',
    detail: 'Sign in once via Steam or GGG on pathofexile.com to auto-detect your AccountName#1234.',
  };
}

const POE_ORIGIN = 'https://www.pathofexile.com';

/** Whether a URL is GGG's `/my-account` page, which redirects to the signed-in user's own profile. */
function isMyAccountUrl(url: string): boolean {
  return URL.canParse(url) && new URL(url).origin === POE_ORIGIN && /^\/my-account\/?$/.test(new URL(url).pathname);
}

/**
 * Starts the title of a window without an address bar with the host of the page it shows, and does
 * the same for every window that page opens. A URL without a host, such as `about:blank`, is shown
 * whole.
 */
function keepSiteInTitle(win: BrowserWindow, title: string): void {
  const showSite = (url: string) => win.setTitle(`${(URL.canParse(url) && new URL(url).host) || url} - ${title}`);
  // Otherwise the page's own title would replace the site.
  win.on('page-title-updated', (ev) => ev.preventDefault());
  win.webContents.on('did-navigate', (_ev, url) => showSite(url));
  // The page chooses the features of a pop-up, and could ask for one that shows no title.
  win.webContents.setWindowOpenHandler(() => ({
    action: 'allow',
    overrideBrowserWindowOptions: { frame: true, titleBarStyle: 'default', fullscreen: false, kiosk: false },
  }));
  win.webContents.on('did-create-window', (child) => {
    keepSiteInTitle(child, title);
    // Until its first page loads, the window is empty and the page that opened it can write to it.
    child.setTitle(`about:blank - ${title}`);
  });
}

/** Options for {@link openPoeAuthWindow}. */
export interface PoeAuthWindowOptions {
  /** Official `pathofexile.com` page to open. */
  url: string;
  /** Window title, shown after the host of the current page. */
  title: string;
  /** Close the window shortly after the account name has been captured. */
  autoCloseOnAccountDetect: boolean;
}

/**
 * Opens a visible official `pathofexile.com` window (for Trade2 auth or account detection) and
 * captures the signed-in `AccountName#1234` once login finishes. No anti-bot bypassing. A profile
 * page counts only when `/my-account` redirected to it: any other may be another player's. If the
 * page cannot be loaded (for example offline), the window is closed and a toast says so. The window
 * has no address bar, so its title starts with the current host, as do those of its pop-ups.
 *
 * @param ctx - Host context.
 * @param options - Page, title, and auto-close behaviour.
 * @returns Resolves when the page has loaded or failed to load.
 */
export async function openPoeAuthWindow(
  ctx: MainContext,
  options: PoeAuthWindowOptions,
): Promise<void> {
  const authWin = new BrowserWindow({
    width: 1080,
    height: 760,
    title: options.title,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  let detected = false;
  let viaMyAccount = false;
  const inspectAuthWindow = async () => {
    if (detected || authWin.isDestroyed()) return;
    try {
      const currentUrl = authWin.webContents.getURL();
      if (!currentUrl.startsWith(`${POE_ORIGIN}/`)) return;
      let account = viaMyAccount ? parseAccountNameFromPoeProfileUrl(currentUrl) : null;

      if (!account) {
        const headerHtml = (await authWin.webContents.executeJavaScript(
          `(() => {
            const el = document.querySelector('#loggedInStatus, .loggedInStatus, #statusBar .profile-link');
            return el ? el.outerHTML : '';
          })()`,
        )) as string;
        account = parseAccountNameFromPoeHtml(headerHtml || '');
      }

      if (account) {
        detected = true;
        saveAndEmitDetectedAccount(ctx, account, 'poe-session');
        if (options.autoCloseOnAccountDetect && !authWin.isDestroyed()) {
          setTimeout(() => {
            if (!authWin.isDestroyed()) authWin.close();
          }, 550);
        }
      }
    } catch {
      // Ignore transient script errors during login navigation
    }
  };

  authWin.webContents.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) viaMyAccount = isMyAccountUrl(url);
  });
  authWin.webContents.on('did-redirect-navigation', ({ url, isMainFrame }) => {
    if (isMainFrame) viaMyAccount ||= isMyAccountUrl(url);
  });
  keepSiteInTitle(authWin, options.title);
  authWin.webContents.on('did-navigate', () => void inspectAuthWindow());
  authWin.webContents.on('did-finish-load', () => void inspectAuthWindow());

  try {
    await authWin.loadURL(options.url);
  } catch (err) {
    // ERR_ABORTED only means the page redirected while loading; a destroyed window was closed by the user.
    if ((err as { code?: string }).code === 'ERR_ABORTED' || authWin.isDestroyed()) return;
    authWin.close();
    // With a toastMessage the renderer only shows the toast and ignores the action.
    sendToRenderer(ctx, 'event:hotkeyTriggered', {
      action: 'openSettings',
      toastMessage: 'Could not open pathofexile.com. Check your internet connection and try again.',
    } satisfies HotkeyTriggeredEvent);
  }
}
