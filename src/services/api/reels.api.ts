import { apiRequest } from './client';
import type { StatusItem } from '@/types/chat';

type ReelsResponse = {
  success?: boolean;
  data?: {
    items?: StatusItem[];
    nextCursor?: string | null;
    hasMore?: boolean;
  } | StatusItem[];
  items?: StatusItem[];
  nextCursor?: string | null;
  hasMore?: boolean;
  pagination?: { nextCursor?: string | null; hasMore?: boolean };
};

export async function getReels(params?: {
  cursor?: string | null;
  limit?: number;
}): Promise<{ items: StatusItem[]; nextCursor: string | null; hasMore: boolean }> {
  const response = await apiRequest<ReelsResponse>('/reels', {
    method: 'GET',
    query: {
      cursor: params?.cursor ?? undefined,
      limit: params?.limit ?? 10,
      type: "video",
    },
  });
  if (__DEV__) {
    console.log(
      '[Reels API] Raw response keys:',
      Object.keys(response ?? {}),
      '| success:',
      response?.success,
      '| data type:',
      response?.data === null ? 'null' : Array.isArray(response?.data) ? 'array' : typeof response?.data,
      '| data keys:',
      response?.data && !Array.isArray(response?.data) ? Object.keys(response.data) : 'n/a',
      '| top-level items:',
      Array.isArray(response?.items) ? response.items.length : 'n/a',
      '| top-level nextCursor:',
      response?.nextCursor,
      '| top-level hasMore:',
      response?.hasMore,
    );
  }
  const data = response?.data;
  const items = Array.isArray(data)
    ? data
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(response?.items)
        ? response.items
        : [];
  const nextCursor =
    (data && !Array.isArray(data) ? data.nextCursor : undefined) ??
    response?.nextCursor ??
    response?.pagination?.nextCursor ??
    null;
  const hasMore =
    (data && !Array.isArray(data) ? data.hasMore : undefined) ??
    response?.hasMore ??
    response?.pagination?.hasMore ??
    false;
  if (__DEV__) {
    console.log(
      '[Reels API] Extracted -> items:',
      items.length,
      '| nextCursor:',
      nextCursor,
      '| hasMore:',
      hasMore,
    );
  }
  return { items, nextCursor, hasMore };
}
