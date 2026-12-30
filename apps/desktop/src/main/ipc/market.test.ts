import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parsePoE2Item, POE2_SAMPLE_ITEMS } from '@poetoolkit/core';
import type { TradeSearchWithEstimateResult } from '../ipc-contract.js';
import { invokeIpc, resetElectronMock } from '../testing/electron-mock.js';
import { createTestContext, type TestContext } from '../testing/fake-context.js';
import { registerMarketHandlers } from './market.js';

vi.mock('electron', () => import('../testing/electron-mock.js'));

describe('market:searchTrade2', () => {
  let t: TestContext;

  beforeEach(async () => {
    resetElectronMock();
    t = await createTestContext();
    registerMarketHandlers(t.ctx);
  });
  afterEach(() => t.cleanup());

  it('counts only the mod filters the search applied', async () => {
    const item = parsePoE2Item(POE2_SAMPLE_ITEMS[0].clipboardText)!;
    const listing = { priceAmount: 5, priceCurrency: 'exalted' };
    t.services.trade.search.mockResolvedValueOnce({
      total: 2,
      listings: [listing, listing],
      unappliedModIds: ['m2'],
    });
    const res = await invokeIpc<TradeSearchWithEstimateResult>('market:searchTrade2', {
      item,
      modFilters: [
        { modId: 'm1', enabled: true },
        { modId: 'm2', enabled: true },
        { modId: 'm3', enabled: false },
      ],
    });
    expect(res.estimate.reasoning).toContain('matching 1 selected mod filter ');
    expect(res.unappliedModIds).toEqual(['m2']);
  });
});
