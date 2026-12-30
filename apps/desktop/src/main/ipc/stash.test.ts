import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invokeIpc, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { registerStashHandlers } from './stash.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

let t: TestContext;
beforeEach(async () => {
  resetElectronMock();
  t = await createTestContext({ debugEnabled: true });
  registerStashHandlers(t.ctx);
});
afterEach(() => t.cleanup());

it('never logs the account name of a stash sync', async () => {
  t.services.stash.syncStash.mockResolvedValueOnce({
    source: 'trade2-public',
    accountName: 'Exile#1234',
    league: 'Standard',
    syncedAtMs: 1,
    tabs: [],
    items: [],
    totalReportedByApi: 0,
  });
  await invokeIpc('stash:syncPublic', 'Exile#1234');
  const logged = JSON.stringify(vi.mocked(t.ctx.log).mock.calls);
  expect(logged).toContain('"hasAccount":true');
  expect(logged).not.toContain('Exile#1234');
});
