export type FeedCacheScope = 'discover' | 'following';

export const FEED_CACHE_SCOPES: readonly FeedCacheScope[] = [
  'discover',
  'following',
];

function sanitizeCacheSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9._-]/g, '_');
}

export function normalizeFeedCacheScope(scope?: string): FeedCacheScope {
  return scope === 'following' ? 'following' : 'discover';
}

export function getFeedCacheFileName(
  userId: string,
  scope?: string
): string {
  const normalized = normalizeFeedCacheScope(scope);
  const suffix = normalized === 'following' ? '_following' : '';
  return `feed_${sanitizeCacheSegment(userId || 'anon')}${suffix}.json`;
}

export function getFeedCacheMemoryExtra(scope?: string): string | undefined {
  const normalized = normalizeFeedCacheScope(scope);
  return normalized === 'discover' ? undefined : normalized;
}
