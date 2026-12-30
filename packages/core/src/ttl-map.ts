/**
 * Small helper for in-memory caches whose entries expire.
 *
 * @module
 */

/**
 * Stores a cache entry and deletes the expired ones, so a long session does not keep every result.
 *
 * @param cache - Cache to update.
 * @param key - Key of the entry.
 * @param entry - Entry with its expiry time.
 */
export function setExpiring<T extends { expiresAt: number }>(cache: Map<string, T>, key: string, entry: T): void {
  const now = Date.now();
  for (const [oldKey, old] of cache) if (old.expiresAt <= now) cache.delete(oldKey);
  cache.set(key, entry);
}
