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
