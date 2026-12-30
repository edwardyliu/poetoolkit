import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSettings } from '@poetoolkit/core';
import { dialog, invokeIpc, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { registerSettingsHandlers } from './settings.js';
import { registerSystemHandlers } from './system.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

let t: TestContext;
beforeEach(async () => {
  resetElectronMock();
  t = await createTestContext();
  registerSettingsHandlers(t.ctx);
  registerSystemHandlers(t.ctx);
});
afterEach(() => t.cleanup());

it('only lets the native picker set the custom browser executable', async () => {
  const patch = { preferredBrowserId: 'custom', customBrowserPath: 'C:\\Windows\\System32\\mshta.exe' };
  const ignored = await invokeIpc<AppSettings>('settings:update', patch);
  expect(ignored).toMatchObject({ preferredBrowserId: 'custom', customBrowserPath: '' });

  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['C:\\Browser\\browser.exe'] });
  await invokeIpc('system:pickCustomBrowserExecutable');
  const next = await invokeIpc<AppSettings>('settings:update', patch);
  expect(next.customBrowserPath).toBe('C:\\Browser\\browser.exe');
});
