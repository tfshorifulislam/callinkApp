import type { PublicUser } from '@/types/chat';

import { apiRequest } from './client';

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
