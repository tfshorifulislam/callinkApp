import type {
  ActiveGroupCallSummary,
  CallRecord,
  PaginationMeta,
} from '@/types/chat';
import { apiRequest } from './client';

type ListCallsResponse = {
  success: boolean;
  data: CallRecord[];
  pagination: PaginationMeta;
};

export async function getActiveCall(): Promise<CallRecord | null> {
  const response = await apiRequest<{ success: boolean; data: CallRecord | null }>(
    '/calls/active'
  );
  return response.data ?? null;
}

export async function getActiveGroupCalls(): Promise<ActiveGroupCallSummary[]> {
  const response = await apiRequest<{
    success: boolean;
    data: ActiveGroupCallSummary[];
  }>('/calls/group/active');
  return response.data ?? [];
}

export async function listConversationCalls(
  conversationId: string,
  params: { page?: number; limit?: number } = {}
): Promise<{ items: CallRecord[]; pagination: PaginationMeta }> {
  const response = await apiRequest<ListCallsResponse>(
    `/conversations/${encodeURIComponent(conversationId)}/calls`,
    {
      method: 'GET',
      query: {
        page: params.page ?? 1,
        limit: params.limit ?? 10,
      },
    }
  );
  return {
    items: response.data ?? [],
    pagination: response.pagination,
  };
}

export async function rejectCallViaApi(callId: string): Promise<{
  data: CallRecord | null;
  alreadyEnded: boolean;
}> {
  const response = await apiRequest<{
    success: boolean;
    data: CallRecord | null;
    alreadyEnded?: boolean;
  }>(`/calls/${encodeURIComponent(callId)}/reject`, {
    method: 'POST',
  });
  return {
    data: response.data ?? null,
    alreadyEnded: Boolean(response.alreadyEnded),
  };
}
