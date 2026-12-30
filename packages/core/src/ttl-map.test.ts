import { afterEach, expect, it, vi } from 'vitest';
import { Poe2WikiClient } from './codex/wiki-client.js';
import { parsePoE2Item } from './item-parser/parser.js';
import { POE2_SAMPLE_ITEMS } from './item-parser/samples.js';
import { Trade2Client } from './market/trade2-client.js';

afterEach(() => vi.useRealTimers());

it('drops expired results from the trade and wiki caches when a new one is stored', async () => {
  vi.useFakeTimers({ now: 0 });
  const respond = (body: unknown) => async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    json: async () => body,
    text: async () => '',
  });
  const wiki = new Poe2WikiClient(respond({ query: { search: [], pages: { 1: { title: 'Page', extract: 'Text' } } } }));
  const trade = new Trade2Client(respond({ id: 'q', result: [], total: 0 }));
  const item = parsePoE2Item(POE2_SAMPLE_ITEMS[1].clipboardText)!;
  const lookUp = async (name: string) => {
    await wiki.searchArticles(name);
    await wiki.fetchArticleSummary(name);
    await trade.search({ league: name, item });
  };
  const sizes = () => [wiki['searchCache'].size, wiki['summaryCache'].size, trade['searchCache'].size];

  await lookUp('first');
  await lookUp('second');
  expect(sizes()).toEqual([2, 2, 2]);
  vi.setSystemTime(11 * 60_000);
  await lookUp('third');
  expect(sizes()).toEqual([1, 1, 1]);
});
