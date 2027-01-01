import { Alert } from 'react-native';
import type { PublicUser } from '@/types/chat';

import { ApiError, apiRequest } from './client';

export type FollowButtonState = 'self' | 'follow' | 'following' | 'follow_back';

export type FollowRelationshipStatus = {
  userId: string;
  targetUserId: string;
  isFollowing: boolean;
  followsMe: boolean;
  status: FollowButtonState;
  followersCount: number;
  followingCount: number;
};

export type FollowUserItem = {
  id: string;
  user: PublicUser;
  isFollowing: boolean;
  followsMe: boolean;
  followStatus: FollowButtonState;
  createdAt: string;
};

export const SUGGESTED_FOLLOWS_BATCH_SIZE = 12;

export type SuggestedFollowsPage = {
  items: FollowUserItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type PaginatedFollowUsers = {
  items: FollowUserItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

type ApiEnvelope<T> = {
  success: boolean;
  data: T;
  message?: string;
};

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeSuggestedFollowStatus(
  value: unknown,
  isFollowing: boolean
): FollowButtonState {
  if (
    value === 'self' ||
    value === 'follow' ||
    value === 'following' ||
    value === 'follow_back'
  ) {
    return value;
  }
  return isFollowing ? 'following' : 'follow';
}

function normalizeSuggestedFollowItem(raw: unknown): FollowUserItem | null {
  const record = asRecord(raw);
  if (!record) return null;
  const source = asRecord(record.user) ?? record;
  const userId = asString(source.id) || asString(record.userId);
  const username = asString(source.username);
  if (!userId || !username) return null;

  const rawStatus = record.followStatus ?? record.status;
  const isFollowing =
    record.isFollowing === true ||
    rawStatus === 'following' ||
    rawStatus === 'follow_back';
  const followStatus = normalizeSuggestedFollowStatus(rawStatus, isFollowing);

  return {
    id: asString(record.id) || userId,
    user: {
      id: userId,
      name: asString(source.name) || username,
      username,
      avatarUrl:
        typeof source.avatarUrl === 'string' ? source.avatarUrl : null,
      bio: asString(source.bio),
      isVerified: source.isVerified === true,
      online: source.online === true,
      lastSeen: typeof source.lastSeen === 'string' ? source.lastSeen : null,
      followersCount:
        typeof source.followersCount === 'number'
          ? source.followersCount
          : undefined,
      followingCount:
        typeof source.followingCount === 'number'
          ? source.followingCount
          : undefined,
    },
    isFollowing,
    followsMe: record.followsMe === true,
    followStatus,
    createdAt: asString(record.createdAt),
  };
}

export async function getSuggestedFollows(params?: {
  cursor?: string | null;
  limit?: number;
}): Promise<SuggestedFollowsPage> {
  const requestedLimit =
    typeof params?.limit === 'number' && Number.isFinite(params.limit)
      ? Math.floor(params.limit)
      : SUGGESTED_FOLLOWS_BATCH_SIZE;
  const limit = Math.min(
    SUGGESTED_FOLLOWS_BATCH_SIZE,
    Math.max(1, requestedLimit)
  );
  const cursor = params?.cursor?.trim() || undefined;
  const response = await apiRequest<ApiEnvelope<unknown>>(
    '/follows/suggestions',
    {
      method: 'GET',
      cache: 'no-store',
      query: { limit, cursor },
    }
  );

  const data = response.data;
  const dataRecord = asRecord(data);
  const rawItems = Array.isArray(data)
    ? data
    : Array.isArray(dataRecord?.items)
      ? dataRecord.items
      : Array.isArray(dataRecord?.users)
        ? dataRecord.users
        : Array.isArray(dataRecord?.suggestions)
          ? dataRecord.suggestions
          : [];
  const seen = new Set<string>();
  const items: FollowUserItem[] = [];
  for (const raw of rawItems) {
    const item = normalizeSuggestedFollowItem(raw);
    if (!item || seen.has(item.user.id)) continue;
    seen.add(item.user.id);
    items.push(item);
    if (items.length >= SUGGESTED_FOLLOWS_BATCH_SIZE) break;
  }

  const pagination = asRecord(dataRecord?.pagination);
  const nextCursor =
    asString(dataRecord?.nextCursor).trim() ||
    asString(dataRecord?.cursor).trim() ||
    asString(pagination?.nextCursor).trim() ||
    asString(pagination?.cursor).trim() ||
    null;
  const hasMore =
    typeof dataRecord?.hasMore === 'boolean'
      ? dataRecord.hasMore
      : typeof pagination?.hasMore === 'boolean'
        ? pagination.hasMore
        : Boolean(nextCursor);

  return { items, nextCursor, hasMore };
}

export async function followUser(userId: string): Promise<FollowRelationshipStatus> {
  const response = await apiRequest<ApiEnvelope<FollowRelationshipStatus>>(
    `/follows/${encodeURIComponent(userId)}`,
    { method: 'POST' }
  );
  return response.data;
}

export async function unfollowUser(userId: string): Promise<FollowRelationshipStatus> {
  const response = await apiRequest<ApiEnvelope<FollowRelationshipStatus>>(
    `/follows/${encodeURIComponent(userId)}`,
    { method: 'DELETE' }
  );
  return response.data;
}

export async function getFollowStatus(userId: string): Promise<FollowRelationshipStatus> {
  const response = await apiRequest<ApiEnvelope<FollowRelationshipStatus>>(
    `/follows/status/${encodeURIComponent(userId)}`,
    { method: 'GET' }
  );
  return response.data;
}

export async function listFollowers(
  userId?: string,
  page = 1,
  limit = 20
): Promise<PaginatedFollowUsers> {
  const path = userId
    ? `/follows/${encodeURIComponent(userId)}/followers`
    : '/follows/followers';
  const response = await apiRequest<ApiEnvelope<PaginatedFollowUsers>>(path, {
    method: 'GET',
    query: { page, limit },
  });
  return response.data;
}

export async function listFollowing(
  userId?: string,
  page = 1,
  limit = 20
): Promise<PaginatedFollowUsers> {
  const path = userId
    ? `/follows/${encodeURIComponent(userId)}/following`
    : '/follows/following';
  const response = await apiRequest<ApiEnvelope<PaginatedFollowUsers>>(path, {
    method: 'GET',
    query: { page, limit },
  });
  return response.data;
}

export function showFollowErrorAlert(err: unknown, isUnfollow = false): void {
  if (err instanceof ApiError) {
    if (err.code === 'WEEKLY_FOLLOW_LIMIT_REACHED') {
      Alert.alert(
        'Weekly Follow Limit Reached',
        "You've reached your weekly follow limit of 30. Please wait until next week to follow more people."
      );
      return;
    }
    if (err.code === 'FOLLOW_RATE_LIMIT_EXCEEDED') {
      const waitSeconds =
        typeof err.retryAfterSeconds === 'number' && err.retryAfterSeconds > 0
          ? Math.ceil(err.retryAfterSeconds)
          : null;
      Alert.alert(
        'Slow Down',
        waitSeconds
          ? `You're following too quickly. Please wait ${waitSeconds} seconds before trying again.`
          : "You're following too quickly. Please wait a moment before trying again."
      );
      return;
    }
  }
  Alert.alert(
    isUnfollow ? 'Unfollow' : 'Follow',
    'Could not update follow status. Please try again.'
  );
}
