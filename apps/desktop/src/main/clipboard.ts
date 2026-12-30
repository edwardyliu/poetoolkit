/**
 * The system clipboard as the input adapter uses it: text in and out, plus a copy of everything
 * else on it, so a price check or search paste does not lose a copied image or file.
 *
 * @module
 */
import { clipboard, ClipboardItem } from 'electron';
import type { ClipboardLike } from '@poetoolkit/native-os';

/** Larger content is not worth holding in memory or delaying a price check for. */
const MAX_SAVED_BYTES = 64 * 1024 * 1024;

async function saveAll(): Promise<(() => Promise<void>) | null> {
  const saved: Array<Record<string, Blob>> = [];
  let bytes = 0;
  for (const item of await clipboard.read()) {
    const data: Record<string, Blob> = {};
    for (const type of item.types) {
      // Some formats cannot be read back; keep the ones that can
      const blob = await item.getType(type).catch(() => null);
      if (!(blob instanceof Blob)) continue;
      // Read the bytes now: the clipboard is about to be overwritten
      const buffer = await blob.arrayBuffer();
      bytes += buffer.byteLength;
      if (bytes > MAX_SAVED_BYTES) return null;
      data[type] = new Blob([buffer], { type: blob.type });
    }
    if (Object.keys(data).length > 0) saved.push(data);
  }
  if (saved.length === 0) return null;
  return () => clipboard.write(saved.map((data) => new ClipboardItem(data)));
}

/** Clipboard passed to `captureHoveredItemText` and `sendSingleActionText`. */
export const gameClipboard: ClipboardLike = {
  readText: () => clipboard.readText(),
  writeText: (text) => clipboard.writeText(text),
  saveAll,
};
