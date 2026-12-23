import type { StatusItem } from '@/types/chat';
import { apiRequest } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type PaginationMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

/**
 * Sponsored-post campaigns (`/ads`). Campaigns are created into a
 * pending-review state (no payment provider is integrated yet) and
 * only deliver after admin approval. `budget` is the maximum number
 * of sponsored impressions the campaign may be served.
 */
export type AdCampaignStatus =
  | 'pending'
  | 'active'
  | 'paused'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export type AdCampaign = {
  id: string;
  advertiserId: string;
  postId: string;
  budget: number;
  startAt: string;
  endAt: string;
  status: AdCampaignStatus;
  effectiveStatus: AdCampaignStatus;
  impressions: number;
  clicks: number;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EligibleAdPost = StatusItem & {
  hasLiveCampaign: boolean;
};

export async function getMyAdPosts(params?: {
  page?: number;
  limit?: number;
}): Promise<{ items: EligibleAdPost[]; pagination: PaginationMeta }> {
  const response = await apiRequest<
    DataResponse<{ items: EligibleAdPost[]; pagination: PaginationMeta }>
  >('/ads/my-posts', {
    method: 'GET',
    query: {
      page: params?.page ?? 1,
      limit: Math.min(10, Math.max(1, params?.limit ?? 10)),
    },
  });
  return {
    items: Array.isArray(response.data?.items) ? response.data.items : [],
    pagination: response.data.pagination,
  };
}

export async function createAdCampaign(input: {
  postId: string;
  budget: number;
  startAt: string;
  endAt: string;
}): Promise<AdCampaign> {
  const response = await apiRequest<DataResponse<AdCampaign>>(
    '/ads/campaigns',
    { method: 'POST', body: input }
  );
  return response.data;
}

export async function getMyAdCampaigns(params?: {
  page?: number;
  limit?: number;
}): Promise<{ items: AdCampaign[]; pagination: PaginationMeta }> {
  const response = await apiRequest<
    DataResponse<{ items: AdCampaign[]; pagination: PaginationMeta }>
  >('/ads/campaigns', {
    method: 'GET',
    query: {
      page: params?.page ?? 1,
      limit: Math.min(10, Math.max(1, params?.limit ?? 10)),
    },
  });
  return {
    items: Array.isArray(response.data?.items) ? response.data.items : [],
    pagination: response.data.pagination,
  };
}

export async function updateAdCampaign(
  campaignId: string,
  input: {
    status?: 'active' | 'paused' | 'rejected';
    budget?: number;
    endAt?: string;
  }
): Promise<AdCampaign> {
  const response = await apiRequest<DataResponse<AdCampaign>>(
    `/ads/campaigns/${encodeURIComponent(campaignId)}`,
    { method: 'PATCH', body: input }
  );
  return response.data;
}

export async function cancelAdCampaign(
  campaignId: string
): Promise<AdCampaign> {
  const response = await apiRequest<DataResponse<AdCampaign>>(
    `/ads/campaigns/${encodeURIComponent(campaignId)}`,
    { method: 'DELETE' }
  );
  return response.data;
}

/**
 * Records a sponsored impression (separate from organic feed
 * impressions). The backend applies budget and per-viewer frequency
 * caps; failures are safe to ignore (fire-and-forget tracking).
 */
export async function recordAdImpression(input: {
  campaignId: string;
  postId: string;
}): Promise<{ recorded: boolean; counted: boolean }> {
  const response = await apiRequest<
    DataResponse<{ recorded: boolean; counted: boolean }>
  >('/ads/impressions', { method: 'POST', body: input });
  return response.data;
}

/** Records a sponsored click (at most one counted per user/day). */
export async function recordAdClick(input: {
  campaignId: string;
  postId: string;
}): Promise<{ recorded: boolean; counted: boolean }> {
  const response = await apiRequest<
    DataResponse<{ recorded: boolean; counted: boolean }>
  >('/ads/clicks', { method: 'POST', body: input });
  return response.data;
}
