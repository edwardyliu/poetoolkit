import { afterEach, describe, expect, it, vi } from 'vitest';
import { gameClipboard } from './clipboard.js';
import { clipboard, ClipboardItem, resetElectronMock } from './testing/electron-mock.js';

vi.mock('electron', () => import('./testing/electron-mock.js'));
afterEach(resetElectronMock);

describe('gameClipboard.saveAll', () => {
  it('puts back a copied image and skips formats that cannot be read', async () => {
    const item = new ClipboardItem({ 'image/png': new Blob(['pixels'], { type: 'image/png' }), odd: new Blob([]) });
    const getType = item.getType.bind(item);
    item.getType = async (type) => {
      if (type === 'odd') throw new Error('unreadable');
      return getType(type);
    };
    clipboard.read.mockResolvedValueOnce([item]);

    const restore = await gameClipboard.saveAll!();
    await restore!();
    const [written] = clipboard.write.mock.calls[0][0];
    expect(written.types).toEqual(['image/png']);
    expect(await (await written.getType('image/png')).text()).toBe('pixels');
  });

  it('has nothing to restore for an empty clipboard', async () => {
    expect(await gameClipboard.saveAll!()).toBeNull();
  });
});
