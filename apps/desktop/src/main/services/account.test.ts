import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrowserWindow, net, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { detectPoeAccountSilent, openPoeAuthWindow } from './account.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

const options = { url: 'https://www.pathofexile.com/my-account', title: 'Sign in', autoCloseOnAccountDetect: true };

let t: TestContext;
beforeEach(async () => {
  resetElectronMock();
  t = await createTestContext();
});
afterEach(() => t.cleanup());

it('stops waiting for an account page that never answers', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort());
  net.fetch.mockImplementationOnce(
    (_url, init) => new Promise((_resolve, reject) => init.signal?.aborted && reject(init.signal.reason)),
  );
  expect(await detectPoeAccountSilent(t.ctx)).toMatchObject({ accountName: null, source: 'login-required' });
  timeout.mockRestore();
});

it('closes the sign-in window and shows a toast when the page cannot load', async () => {
  BrowserWindow.loadURL.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'ERR_INTERNET_DISCONNECTED' }));
  await openPoeAuthWindow(t.ctx, options);
  expect(BrowserWindow.created[0].closed).toBe(true);
  expect(t.sent()).toEqual([
    ['event:hotkeyTriggered', expect.objectContaining({ toastMessage: expect.stringContaining('pathofexile.com') })],
  ]);
});

it('keeps the window open when the page only redirected while loading', async () => {
  BrowserWindow.loadURL.mockRejectedValueOnce(Object.assign(new Error('aborted'), { code: 'ERR_ABORTED' }));
  await openPoeAuthWindow(t.ctx, options);
  expect(BrowserWindow.created[0].closed).toBe(false);
  expect(t.sent()).toEqual([]);
});

it('stays quiet when the user closed the window before it loaded', async () => {
  BrowserWindow.loadURL.mockImplementationOnce(async () => {
    BrowserWindow.created[0].close();
    throw Object.assign(new Error('failed'), { code: 'ERR_FAILED' });
  });
  await openPoeAuthWindow(t.ctx, options);
  expect(t.sent()).toEqual([]);
});

/** Opens the sign-in window and visits `urls` as one navigation: the first URL, then its redirects. */
async function visit(...urls: string[]): Promise<void> {
  const { listeners, getURL } = BrowserWindow.created[0].webContents;
  urls.forEach((url, i) =>
    listeners.get(i ? 'did-redirect-navigation' : 'did-start-navigation')!({ url, isMainFrame: true, isSameDocument: false }),
  );
  getURL.mockReturnValue(urls.at(-1)!);
  listeners.get('did-navigate')!({}, urls.at(-1)!);
  await new Promise((resolve) => setImmediate(resolve));
}

it("takes a profile page as the user's own only when /my-account redirected to it", async () => {
  const poe = 'https://www.pathofexile.com';
  const saved = () => t.ctx.settings.get().stashSearch.accountName;
  await openPoeAuthWindow(t.ctx, { ...options, autoCloseOnAccountDetect: false });

  await visit(`${poe}/account/view-profile/OtherSeller-4821`);
  await visit(`${poe}/my-account`, `${poe}/login`);
  await visit(`${poe}/account/view-profile/OtherSeller-4821`);
  await visit('https://example.org/my-account', 'https://example.org/account/view-profile/x');
  expect(saved()).toBe('');

  await visit(`${poe}/login`, `${poe}/my-account`, `${poe}/account/view-profile/Exile-1234`);
  expect(saved()).toBe('Exile#1234');
});

it('shows the current host in the window title', async () => {
  await openPoeAuthWindow(t.ctx, options);
  const [win] = BrowserWindow.created;
  const preventDefault = vi.fn();
  win.listeners.get('page-title-updated')!({ preventDefault }, 'Path of Exile');
  expect(preventDefault).toHaveBeenCalled();
  await visit('https://www.pathofexile.com/login');
  expect(win.setTitle).toHaveBeenLastCalledWith('www.pathofexile.com - Sign in');
  await visit('https://example.org/login');
  expect(win.setTitle).toHaveBeenLastCalledWith('example.org - Sign in');
});

it('shows the site in the title of every window opened from the sign-in window', async () => {
  await openPoeAuthWindow(t.ctx, options);
  let opener = BrowserWindow.created[0];
  for (let depth = 0; depth < 2; depth++) {
    const popup = new BrowserWindow();
    // A page can ask for a pop-up without a title bar, which would hide the site.
    expect(opener.webContents.setWindowOpenHandler.mock.lastCall![0]()).toEqual({
      action: 'allow',
      overrideBrowserWindowOptions: { frame: true, titleBarStyle: 'default', fullscreen: false, kiosk: false },
    });
    opener.webContents.listeners.get('did-create-window')!(popup, { url: 'https://www.pathofexile.com/login' });
    expect(popup.setTitle).toHaveBeenLastCalledWith('about:blank - Sign in');
    const preventDefault = vi.fn();
    popup.listeners.get('page-title-updated')!({ preventDefault }, 'www.pathofexile.com - Sign in');
    expect(preventDefault).toHaveBeenCalled();
    popup.webContents.listeners.get('did-navigate')!({}, 'https://example.org/login');
    expect(popup.setTitle).toHaveBeenLastCalledWith('example.org - Sign in');
    opener = popup;
  }
});

it('reads the name on other pages only from the signed-in status element', async () => {
  await openPoeAuthWindow(t.ctx, { ...options, autoCloseOnAccountDetect: false });
  const { executeJavaScript } = BrowserWindow.created[0].webContents;
  executeJavaScript.mockResolvedValue(
    '<div id="loggedInStatus"><a href="/account/view-profile/Exile-1234">Profile</a></div>',
  );
  await visit('https://www.pathofexile.com/trade2');
  expect(executeJavaScript.mock.calls[0][0]).not.toContain("('.profile-link");
  expect(t.ctx.settings.get().stashSearch.accountName).toBe('Exile#1234');
});
