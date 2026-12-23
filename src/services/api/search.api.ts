import type { StatusItem } from '@/types/chat';
import { apiRequest } from './client';

export type SearchTabType = 'top' | 'people' | 'posts' | 'hashtags';

export interface SearchPersonItem {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  isVerified: boolean;
  verifiedUntil: string | null;
}

export interface SearchHashtagItem {
  id: string;
  name: string;
  postCount: number;
}

export interface SearchPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface UnifiedSearchResponse {
  query: string;
  type: SearchTabType;
  people: SearchPersonItem[];
  posts: StatusItem[];
  hashtags: SearchHashtagItem[];
  pagination: SearchPagination;
}

export interface HashtagPostsResponse {
  hashtag: string;
  items: StatusItem[];
  pagination: SearchPagination;
}

export const SEARCH_PAGE_LIMIT = 20;

export async function searchAll(params: {
  q: string;
  type?: SearchTabType;
  page?: number;
  limit?: number;
}): Promise<UnifiedSearchResponse> {
  const response = await apiRequest<{
    success: boolean;
    data: UnifiedSearchResponse;
  }>('/search', {
    method: 'GET',
    query: {
      q: params.q.trim(),
      type: params.type ?? 'top',
      page: params.page ?? 1,
      limit: Math.min(SEARCH_PAGE_LIMIT, Math.max(1, params.limit ?? SEARCH_PAGE_LIMIT)),
    },
  });
  return response.data;
}

export async function getHashtagPosts(
  tag: string,
  page = 1,
  limit = SEARCH_PAGE_LIMIT
): Promise<HashtagPostsResponse> {
  const normalized = tag.replace(/^#+/, '').trim().toLowerCase();
  const response = await apiRequest<{
    success: boolean;
    data: { hashtag: string; items: StatusItem[] };
    pagination: SearchPagination;
  }>(`/search/hashtags/${encodeURIComponent(normalized)}`, {
    method: 'GET',
    query: {
      page,
      limit: Math.min(SEARCH_PAGE_LIMIT, Math.max(1, limit)),
    },
  });
  return {
    hashtag: response.data.hashtag,
    items: response.data.items,
    pagination: response.pagination,
  };
}
