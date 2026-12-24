export const MAX_SHARED_CACHE_BYTES = 300 * 1024 * 1024;
export const METADATA_RESERVE_BYTES = 10 * 1024 * 1024;
export const MAX_MEDIA_CACHE_BYTES =
  MAX_SHARED_CACHE_BYTES - METADATA_RESERVE_BYTES;

export type CacheMediaKind = 'image' | 'video' | 'audio' | 'file';
export type CacheMediaScope = 'chat' | 'status' | 'shared';

export interface BudgetedMediaEntry {
  key: string;
  scope: CacheMediaScope;
  sizeBytes: number;
  lastAccessedAt: number;
  expiresAt: number | null;
}

/**
 * Only Home / Status feed media (and shared avatars used in Home/Status)
 * may be persisted for offline use. Chat media is excluded.
 */
export function isHomeCacheScope(scope: CacheMediaScope): boolean {
  return scope === 'status' || scope === 'shared';
}

/**
 * Selects entries to evict (expired first, then least-recently-used by
 * `lastAccessedAt`) until `currentTotal + incomingBytes <= maxBytes`.
 * Protected keys and entries currently marked in-use are never evicted.
 */
export function selectEvictedMediaKeys<T extends BudgetedMediaEntry>(params: {
  entries: T[];
  incomingBytes: number;
  maxBytes?: number;
  protectedKey?: string;
  isInUse?: (key: string) => boolean;
  now?: number;
}): string[] {
  const {
    entries,
    incomingBytes,
    maxBytes = MAX_MEDIA_CACHE_BYTES,
    protectedKey,
    isInUse,
    now = Date.now(),
  } = params;

  let total = entries.reduce((sum, entry) => sum + (entry.sizeBytes || 0), 0);
  if (total + incomingBytes <= maxBytes) {
    return [];
  }

  const candidates = entries
    .filter((entry) => entry.key !== protectedKey && !(isInUse?.(entry.key) ?? false))
    .sort((a, b) => {
      const aExpired = a.expiresAt !== null && a.expiresAt <= now ? 0 : 1;
      const bExpired = b.expiresAt !== null && b.expiresAt <= now ? 0 : 1;
      if (aExpired !== bExpired) return aExpired - bExpired;
      return a.lastAccessedAt - b.lastAccessedAt;
    });

  const evicted: string[] = [];
  for (const candidate of candidates) {
    if (total + incomingBytes <= maxBytes) break;
    evicted.push(candidate.key);
    total -= candidate.sizeBytes || 0;
  }

  return evicted;
}
