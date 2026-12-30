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
