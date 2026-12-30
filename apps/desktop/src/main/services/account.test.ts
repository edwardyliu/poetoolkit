import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BrowserWindow, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { openPoeAuthWindow } from './account.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

const options = { url: 'https://www.pathofexile.com/my-account', title: 'Sign in', autoCloseOnAccountDetect: true };

let t: TestContext;
beforeEach(async () => {
  resetElectronMock();
  t = await createTestContext();
});
afterEach(() => t.cleanup());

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
  listeners.get('did-navigate')!();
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

it('reads the name on other pages only from the signed-in status element', async () => {
  await openPoeAuthWindow(t.ctx, { ...options, autoCloseOnAccountDetect: false });
  const { executeJavaScript } = BrowserWindow.created[0].webContents;
  executeJavaScript.mockResolvedValue(
    '<div id="loggedInStatus"><a href="/account/view-profile/Exile-1234">Profile</a></div>',
  );
  await visit('https://www.pathofexile.com/trade2');
  expect(executeJavaScript.mock.calls[0][0]).toContain("querySelector('#loggedInStatus')");
  expect(t.ctx.settings.get().stashSearch.accountName).toBe('Exile#1234');
});
