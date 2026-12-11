import type { StatusItem } from '@/types/chat';
import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

/**
 * Personalized feed API (`/feed`). The client base URL already ends in
 * `/api`, so these paths map to `/api/feed...` on the server. Feed items
 * are the existing StatusItem shape plus `feedSource` /
 * `recommendationReason` (declared on StatusItem in types/chat).
 */
export type PersonalizedFeedPage = {
  items: StatusItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

const MAX_FEED_LIMIT = 50;
const DEFAULT_FEED_LIMIT = 20;

function clampFeedLimit(limit?: number): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return DEFAULT_FEED_LIMIT;
  }
  return Math.min(MAX_FEED_LIMIT, Math.max(1, Math.floor(limit)));
}

/**
 * Fetches one cursor page of the personalized feed. Without a cursor the
 * first (freshest) page is returned; pass the previous page's
 * `nextCursor` to continue. The backend may return fewer items than
 * requested — callers must not assume a fixed page size.
 */
export async function getPersonalizedFeed(params?: {
  cursor?: string | null;
  limit?: number;
  type?: 'text' | 'image' | 'video';
}): Promise<PersonalizedFeedPage> {
  const response = await apiRequest<DataResponse<PersonalizedFeedPage>>(
    '/feed',
    {
      method: 'GET',
      query: {
        cursor: params?.cursor ? params.cursor : undefined,
        limit: clampFeedLimit(params?.limit),
        type: params?.type,
      },
    }
  );
  const data = response.data;
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    nextCursor:
      typeof data?.nextCursor === 'string' && data.nextCursor
        ? data.nextCursor
        : null,
    hasMore: Boolean(data?.hasMore),
  };
}

/**
 * Batch-tracks impressions for posts actually displayed to the user.
 * Callers should batch/debounce (see StatusPanel) and may fire-and-forget;
 * failures are the caller's cue to queue the IDs locally for retry.
 */
export async function sendFeedImpressions(postIds: string[]): Promise<void> {
  const uniqueIds = Array.from(
    new Set(postIds.filter((id) => typeof id === 'string' && id.length > 0))
  );
  if (uniqueIds.length === 0) return;
  await apiRequest<{ success: boolean }>('/feed/impressions', {
    method: 'POST',
    body: { postIds: uniqueIds },
  });
}

/** Dismisses a recommended post from the user's personalized feed. */
export async function hideFeedPost(postId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/feed/${encodeURIComponent(postId)}/hide`,
    { method: 'POST', body: {} }
  );
}

export type FeedPreferences = {
  interests: string[];
  excludedTopics: string[];
};

function normalizeFeedPreferences(value: unknown): FeedPreferences {
  const record =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  return {
    interests: Array.isArray(record.interests)
      ? record.interests.filter(
          (item): item is string => typeof item === 'string'
        )
      : [],
    excludedTopics: Array.isArray(record.excludedTopics)
      ? record.excludedTopics.filter(
          (item): item is string => typeof item === 'string'
        )
      : [],
  };
}

/** Fetches the signed-in user's feed preferences (topics are backend-owned). */
export async function getFeedPreferences(): Promise<FeedPreferences> {
  const response = await apiRequest<DataResponse<FeedPreferences>>(
    '/feed/preferences',
    { method: 'GET' }
  );
  return normalizeFeedPreferences(response.data);
}

/** Updates feed preferences; returns the server-normalized result. */
export async function updateFeedPreferences(
  preferences: FeedPreferences
): Promise<FeedPreferences> {
  const body: FeedPreferences = {
    interests: Array.isArray(preferences?.interests)
      ? preferences.interests
      : [],
    excludedTopics: Array.isArray(preferences?.excludedTopics)
      ? preferences.excludedTopics
      : [],
  };
  const response = await apiRequest<DataResponse<FeedPreferences>>(
    '/feed/preferences',
    { method: 'PUT', body }
  );
  // Fall back to what we sent if the response ever omits the object.
  return response.data
    ? normalizeFeedPreferences(response.data)
    : body;
}
