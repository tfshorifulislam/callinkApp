import type {
  FollowButtonState,
  FollowUserItem,
  SuggestedFollowsPage,
} from '../api/follows.api';

export const SUGGESTED_FOLLOWS_BATCH_SIZE = 12;

export type SuggestedFollowsCacheEntry = SuggestedFollowsPage;

type SuggestedFollowsFetcher = (params: {
  cursor: string | null;
  limit: number;
}) => Promise<SuggestedFollowsPage>;

const cache = new Map<string, SuggestedFollowsCacheEntry>();
const inFlight = new Map<string, Promise<SuggestedFollowsCacheEntry>>();
const attempted = new Set<string>();

function cleanPart(value: string): string {
  return value.trim() || 'default';
}

export function getSuggestedFollowsCacheKey(
  userId: string,
  feedSessionKey: string
): string {
  return `${cleanPart(userId)}:${cleanPart(feedSessionKey)}`;
}

export function getSuggestedFollowsCacheEntry(
  userId: string,
  feedSessionKey: string
): SuggestedFollowsCacheEntry | null {
  if (!userId) return null;
  return cache.get(getSuggestedFollowsCacheKey(userId, feedSessionKey)) ?? null;
}

export function shouldFetchSuggestedFollowsBatch(
  entry: SuggestedFollowsCacheEntry | null
): boolean {
  if (!entry) return true;
  if (entry.items.length === 0) return false;
  const exhausted = entry.items.every(
    (item) =>
      item.isFollowing ||
      item.followStatus === 'following' ||
      item.followStatus === 'self'
  );
  return exhausted && entry.hasMore && Boolean(entry.nextCursor);
}

export function hasAttemptedSuggestedFollowsLoad(
  userId: string,
  feedSessionKey: string
): boolean {
  if (!userId) return false;
  return attempted.has(getSuggestedFollowsCacheKey(userId, feedSessionKey));
}

export function isSuggestedFollowsLoadInFlight(
  userId: string,
  feedSessionKey: string
): boolean {
  if (!userId) return false;
  return inFlight.has(getSuggestedFollowsCacheKey(userId, feedSessionKey));
}

export function setSuggestedFollowsCacheEntry(
  userId: string,
  feedSessionKey: string,
  page: SuggestedFollowsPage
): SuggestedFollowsCacheEntry {
  const key = getSuggestedFollowsCacheKey(userId, feedSessionKey);
  const seen = new Set<string>();
  const items: FollowUserItem[] = [];
  for (const item of page.items) {
    const id = item?.user?.id;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push(item);
    if (items.length >= SUGGESTED_FOLLOWS_BATCH_SIZE) break;
  }
  const nextCursor =
    typeof page.nextCursor === 'string' && page.nextCursor.trim()
      ? page.nextCursor
      : null;
  const entry: SuggestedFollowsCacheEntry = {
    items,
    nextCursor,
    hasMore: Boolean(page.hasMore),
  };
  cache.set(key, entry);
  return entry;
}

export async function loadSuggestedFollowsBatch({
  userId,
  feedSessionKey,
  fetcher,
}: {
  userId: string;
  feedSessionKey: string;
  fetcher: SuggestedFollowsFetcher;
}): Promise<SuggestedFollowsCacheEntry> {
  if (!userId) {
    return { items: [], nextCursor: null, hasMore: false };
  }

  const key = getSuggestedFollowsCacheKey(userId, feedSessionKey);
  const existing = cache.get(key) ?? null;
  if (!shouldFetchSuggestedFollowsBatch(existing)) {
    return existing as SuggestedFollowsCacheEntry;
  }

  const currentRequest = inFlight.get(key);
  if (currentRequest) return currentRequest;

  attempted.add(key);
  const cursor = existing?.nextCursor ?? null;
  const request = Promise.resolve()
    .then(() =>
      fetcher({
        cursor,
        limit: SUGGESTED_FOLLOWS_BATCH_SIZE,
      })
    )
    .then((page) => setSuggestedFollowsCacheEntry(userId, feedSessionKey, page))
    .finally(() => {
      if (inFlight.get(key) === request) {
        inFlight.delete(key);
      }
    });

  inFlight.set(key, request);
  return request;
}

export function markSuggestedFollowsFollowed(
  userId: string,
  feedSessionKey: string,
  targetUserId: string,
  result: {
    isFollowing: boolean;
    status: FollowButtonState;
  }
): SuggestedFollowsCacheEntry | null {
  if (!userId || !targetUserId) return null;
  const key = getSuggestedFollowsCacheKey(userId, feedSessionKey);
  const existing = cache.get(key);
  if (!existing) return null;

  let changed = false;
  const items = existing.items.map((item) => {
    if (item.user.id !== targetUserId) return item;
    if (
      item.isFollowing === result.isFollowing &&
      item.followStatus === result.status
    ) {
      return item;
    }
    changed = true;
    return {
      ...item,
      isFollowing: result.isFollowing,
      followStatus: result.status,
    };
  });

  if (!changed) return existing;
  const next: SuggestedFollowsCacheEntry = { ...existing, items };
  cache.set(key, next);
  return next;
}

export function clearSuggestedFollowsCacheForUser(userId: string): void {
  if (!userId) return;
  const prefix = `${cleanPart(userId)}:`;
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
  for (const key of Array.from(inFlight.keys())) {
    if (key.startsWith(prefix)) inFlight.delete(key);
  }
  for (const key of Array.from(attempted.keys())) {
    if (key.startsWith(prefix)) attempted.delete(key);
  }
}

export function clearSuggestedFollowsCache(): void {
  cache.clear();
  inFlight.clear();
  attempted.clear();
}
