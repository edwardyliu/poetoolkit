import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppSettings } from '@poetoolkit/core';
import { dialog, invokeIpc, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, economySnapshot, type TestContext } from '../testing/fake-context.js';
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

it('accepts a new network Client.txt path only from the native picker', async () => {
  const share = '\\\\nas\\games\\Client.txt';
  for (const clientLogPath of [share, '//nas/games/Client.txt', ' \\\\?\\UNC\\nas\\Client.txt']) {
    await expect(invokeIpc('settings:update', { clientLogPath })).rejects.toThrow('Browse');
  }
  expect(t.bridge.gameLog.start).not.toHaveBeenCalled();
  expect(t.ctx.settings.get().clientLogPath).toBe('');

  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [share] });
  await invokeIpc('system:pickClientLogFile');
  // The renderer saves the picked path again.
  expect(await invokeIpc('settings:update', { clientLogPath: share })).toMatchObject({ clientLogPath: share });

  await invokeIpc('settings:update', { clientLogPath: 'D:\\Games\\Client.txt' });
  expect(t.bridge.gameLog.start).toHaveBeenLastCalledWith('D:\\Games\\Client.txt');
});

it('does not let settings:update change plugin configs', async () => {
  const before = t.ctx.settings.get().plugins;
  await invokeIpc('settings:update', { plugins: { pob: { enabled: true, config: { buildPlannerDirOverride: 'x' } } } });
  expect(t.ctx.settings.get().plugins).toEqual(before);
});

it('sends the newest settings once the prices of a new league arrive', async () => {
  let finish = () => {};
  t.services.economy.refresh.mockImplementationOnce(
    (league: string) => new Promise((resolve) => { finish = () => resolve(economySnapshot(league)); }),
  );
  await invokeIpc('settings:update', { league: 'Standard' });
  await invokeIpc('settings:update', { overlayOpacity: 0.5 });
  finish();
  await vi.waitFor(() => expect(t.sent().map(([channel]) => channel)).toContain('event:leagueSync'));
  const [, payload] = t.sent().find(([channel]) => channel === 'event:leagueSync')! as [string, { settings: AppSettings }];
  expect(payload.settings.overlayOpacity).toBe(0.5);
});
