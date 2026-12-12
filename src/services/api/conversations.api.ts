import type { Chat, ConversationParticipant, PaginationMeta } from '@/types/chat';
import { apiRequest } from './client';

type ListConversationsResponse = {
  success: boolean;
  data: Chat[];
  pagination: PaginationMeta;
};

type CreateConversationResponse = {
  success: boolean;
  created: boolean;
  data: Chat;
};

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type MessageResponse = {
  success: boolean;
  message: string;
};

export async function listConversations(params: {
  search?: string;
  page?: number;
  limit?: number;
} = {}): Promise<{ items: Chat[]; pagination: PaginationMeta }> {
  const response = await apiRequest<ListConversationsResponse>('/conversations', {
    method: 'GET',
    query: {
      search: params.search,
      page: params.page ?? 1,
      limit: params.limit ?? 50,
    },
  });

  return {
    items: response.data,
    pagination: response.pagination,
  };
}

export async function createConversation(
  input: { participantId: string } | { username: string }
): Promise<{ conversation: Chat; created: boolean }> {
  const response = await apiRequest<CreateConversationResponse>('/conversations', {
    method: 'POST',
    body: input,
  });

  return {
    conversation: response.data,
    created: response.created,
  };
}

export async function createGroup(input: {
  name: string;
  description?: string;
  memberIds: string[];
}): Promise<Chat> {
  const response = await apiRequest<DataResponse<Chat>>('/conversations', {
    method: 'POST',
    body: {
      type: 'group',
      ...input,
    },
  });
  return response.data;
}

export async function getConversation(conversationId: string): Promise<Chat> {
  const response = await apiRequest<DataResponse<Chat>>(
    `/conversations/${encodeURIComponent(conversationId)}`,
    { method: 'GET' }
  );
  return response.data;
}

export async function getConversationParticipants(
  conversationId: string
): Promise<ConversationParticipant[]> {
  const response = await apiRequest<DataResponse<ConversationParticipant[]>>(
    `/conversations/${encodeURIComponent(conversationId)}/participants`,
    { method: 'GET' }
  );
  return response.data;
}

export async function pinConversation(
  conversationId: string,
  pinned: boolean
): Promise<void> {
  await apiRequest<MessageResponse>(
    `/conversations/${encodeURIComponent(conversationId)}/pin`,
    {
      method: 'PATCH',
      body: { pinned },
    }
  );
}

export async function muteConversation(
  conversationId: string,
  muted: boolean
): Promise<void> {
  await apiRequest<MessageResponse>(
    `/conversations/${encodeURIComponent(conversationId)}/mute`,
    {
      method: 'PATCH',
      body: { muted },
    }
  );
}

export async function archiveConversation(
  conversationId: string,
  archived: boolean
): Promise<void> {
  await apiRequest<MessageResponse>(
    `/conversations/${encodeURIComponent(conversationId)}/archive`,
    {
      method: 'PATCH',
      body: { archived },
    }
  );
}

export async function setConversationDisappearing(
  conversationId: string,
  ttlSeconds: number | null
): Promise<{ conversationId: string; disappearingTtlSeconds: number | null }> {
  const response = await apiRequest<
    DataResponse<{
      conversationId: string;
      disappearingTtlSeconds: number | null;
    }>
  >(`/conversations/${encodeURIComponent(conversationId)}/disappearing`, {
    method: 'PATCH',
    body: { ttlSeconds },
  });
  return response.data;
}

export async function deleteConversation(conversationId: string): Promise<void> {
  await apiRequest<MessageResponse>(
    `/conversations/${encodeURIComponent(conversationId)}/for-me`,
    { method: 'DELETE' }
  );
}

export async function leaveGroup(
  conversationId: string
): Promise<{ groupDeleted: boolean; promotedUserId: string | null }> {
  const response = await apiRequest<
    DataResponse<{ groupDeleted: boolean; promotedUserId: string | null }>
  >(`/conversations/${encodeURIComponent(conversationId)}/leave`, {
    method: 'POST',
  });
  return response.data;
}

export async function deleteGroup(conversationId: string): Promise<void> {
  await apiRequest<MessageResponse>(
    `/conversations/${encodeURIComponent(conversationId)}`,
    { method: 'DELETE' }
  );
}

export async function acceptMessageRequest(conversationId: string): Promise<Chat> {
  const response = await apiRequest<DataResponse<Chat>>(
    `/conversations/${encodeURIComponent(conversationId)}/request/accept`,
    { method: 'POST' }
  );
  return response.data;
}

export async function rejectMessageRequest(conversationId: string): Promise<Chat> {
  const response = await apiRequest<DataResponse<Chat>>(
    `/conversations/${encodeURIComponent(conversationId)}/request/reject`,
    { method: 'POST' }
  );
  return response.data;
}
