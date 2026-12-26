import { File, Paths } from 'expo-file-system';

import { API_BASE_URL } from '@/constants/api';
import type {
  Message,
  MessageReactionSummary,
  PaginationMeta,
  SendMessageInput,
} from '@/types/chat';
import { ApiError, apiRequest, getApiAccessToken } from './client';

type ListMessagesResponse = {
  success: boolean;
  data: Message[];
  pagination: PaginationMeta;
};

type DataResponse<T> = {
  success: boolean;
  data: T;
};

export async function getMessages(
  conversationId: string,
  params: { page?: number; limit?: number; before?: string | null } = {}
): Promise<{ items: Message[]; pagination: PaginationMeta }> {
  const response = await apiRequest<ListMessagesResponse>(
    `/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'GET',
      query: {
        page: params.page ?? 1,
        limit: params.limit ?? 50,
        ...(params.before ? { before: params.before } : {}),
      },
    }
  );
  return {
    items: response.data,
    pagination: response.pagination,
  };
}

export async function sendMessage(
  conversationId: string,
  input: SendMessageInput
): Promise<Message> {
  const response = await apiRequest<DataResponse<Message>>(
    `/conversations/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      body: input,
    }
  );
  return response.data;
}

export async function markConversationRead(
  conversationId: string
): Promise<{
  conversationId: string;
  updatedMessageIds: string[];
  expirations: { messageId: string; expiresAt: string | null }[];
}> {
  const response = await apiRequest<
    DataResponse<{
      conversationId: string;
      updatedMessageIds: string[];
      expirations: { messageId: string; expiresAt: string | null }[];
    }>
  >(`/conversations/${encodeURIComponent(conversationId)}/read`, {
    method: 'PATCH',
  });
  return response.data;
}

export async function editMessage(
  messageId: string,
  content: string
): Promise<Message> {
  const response = await apiRequest<DataResponse<Message>>(
    `/messages/${encodeURIComponent(messageId)}`,
    {
      method: 'PATCH',
      body: { content },
    }
  );
  return response.data;
}

export async function deleteMessage(messageId: string): Promise<Message> {
  const response = await apiRequest<DataResponse<Message>>(
    `/messages/${encodeURIComponent(messageId)}`,
    { method: 'DELETE' }
  );
  return response.data;
}

export async function toggleMessageReaction(
  messageId: string,
  emoji: string
): Promise<{
  messageId: string;
  conversationId: string;
  reactions: MessageReactionSummary[];
}> {
  const response = await apiRequest<
    DataResponse<{
      messageId: string;
      conversationId: string;
      reactions: MessageReactionSummary[];
    }>
  >(`/messages/${encodeURIComponent(messageId)}/reactions`, {
    method: 'POST',
    body: { emoji },
  });
  return response.data;
}

export async function starMessage(messageId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/messages/${encodeURIComponent(messageId)}/star`,
    { method: 'POST' }
  );
}

export async function unstarMessage(messageId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/messages/${encodeURIComponent(messageId)}/star`,
    { method: 'DELETE' }
  );
}

export async function getStarredMessages(): Promise<Message[]> {
  const response = await apiRequest<DataResponse<Message[]>>('/messages/starred', {
    method: 'GET',
  });
  return response.data;
}

export async function pinMessage(
  messageId: string,
  pinned: boolean
): Promise<Message> {
  const response = await apiRequest<DataResponse<Message>>(
    `/messages/${encodeURIComponent(messageId)}/pin`,
    {
      method: 'PATCH',
      body: { pinned },
    }
  );
  return response.data;
}

export async function forwardMessage(
  messageId: string,
  conversationIds: string[]
): Promise<Message[]> {
  const response = await apiRequest<DataResponse<Message[]>>(
    `/messages/${encodeURIComponent(messageId)}/forward`,
    {
      method: 'POST',
      body: { conversationIds },
    }
  );
  return response.data;
}

export const MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const E2EE_FRAMING_OVERHEAD_BYTES = 4096;

export function getMessageAttachmentSizeLimit(mimeType?: string): {
  maxBytes: number;
  limitMb: number;
  label: string;
} {
  const normalized = (mimeType ?? '').trim().toLowerCase();
  if (normalized.startsWith('image/')) {
    return { maxBytes: MAX_IMAGE_ATTACHMENT_BYTES, limitMb: 10, label: 'Image' };
  }
  if (normalized.startsWith('video/')) {
    return { maxBytes: MAX_VIDEO_ATTACHMENT_BYTES, limitMb: 25, label: 'Video' };
  }
  if (normalized.startsWith('audio/')) {
    return { maxBytes: MAX_AUDIO_ATTACHMENT_BYTES, limitMb: 10, label: 'Audio' };
  }
  return { maxBytes: MAX_ATTACHMENT_BYTES, limitMb: 25, label: 'Attachment' };
}

export type UploadedAttachmentResult = {
  attachmentToken: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
};

export function resolveAttachmentUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const normalized = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
  return `${API_BASE_URL}${normalized}`;
}

export async function uploadMessageAttachment(
  conversationId: string,
  input: {
    uri: string;
    fileName: string;
    mimeType?: string;
    byteSize?: number;
  },
  onProgress?: (percent: number) => void
): Promise<UploadedAttachmentResult> {
  const preLimit = getMessageAttachmentSizeLimit(input.mimeType);
  if (input.byteSize && input.byteSize > preLimit.maxBytes + E2EE_FRAMING_OVERHEAD_BYTES) {
    throw new ApiError(
      `${preLimit.label} exceeds maximum size of ${preLimit.limitMb} MB.`,
      413
    );
  }

  const fileRes = await fetch(input.uri);
  const blob = await fileRes.blob();
  if (blob.size <= 0) {
    throw new ApiError('Attachment file cannot be empty.', 400);
  }
  const fileName = input.fileName || `attachment-${Date.now()}`;
  const mimeType = input.mimeType || blob.type || 'application/octet-stream';
  const isEncryptedPayload =
    mimeType === 'application/octet-stream' &&
    fileName.toLowerCase().endsWith('.enc');
  const limit = getMessageAttachmentSizeLimit(mimeType);
  const maxAllowed = isEncryptedPayload
    ? limit.maxBytes + E2EE_FRAMING_OVERHEAD_BYTES
    : limit.maxBytes;
  if (blob.size > maxAllowed) {
    throw new ApiError(
      `${limit.label} exceeds maximum size of ${limit.limitMb} MB.`,
      413
    );
  }

  return new Promise((resolve, reject) => {
    const params = new URLSearchParams();
    params.set('fileName', fileName);
    const url = `${API_BASE_URL}/conversations/${encodeURIComponent(
      conversationId
    )}/attachments/upload?${params.toString()}`;

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);

    const token = getApiAccessToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    xhr.setRequestHeader('Content-Type', mimeType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(Math.min(95, Math.round((event.loaded / event.total) * 95)));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          success?: boolean;
          data?: UploadedAttachmentResult;
          message?: string;
          code?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.data) {
          onProgress?.(100);
          resolve(parsed.data);
          return;
        }
        reject(
          new ApiError(
            parsed.message || `Upload failed (${xhr.status})`,
            xhr.status,
            parsed.code
          )
        );
      } catch {
        reject(new ApiError(`Upload failed (${xhr.status})`, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error during attachment upload', 0, 'NETWORK_ERROR'));
    };

    xhr.send(blob);
  });
}

export async function uploadEncryptedMessageAttachment(
  conversationId: string,
  ciphertextBytes: Uint8Array,
  originalFileName: string,
  onProgress?: (percent: number) => void,
  originalMimeType?: string
): Promise<UploadedAttachmentResult> {
  if (ciphertextBytes.byteLength <= 0) {
    throw new ApiError('Encrypted attachment cannot be empty.', 400);
  }
  const limit = getMessageAttachmentSizeLimit(originalMimeType);
  if (ciphertextBytes.byteLength > limit.maxBytes + E2EE_FRAMING_OVERHEAD_BYTES) {
    throw new ApiError(
      `${limit.label} exceeds maximum size of ${limit.limitMb} MB.`,
      413
    );
  }

  const tempFile = new File(
    Paths.cache,
    `enc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.bin`
  );
  // Expo SDK 58 File.write() is async: await completion so fetch(tempFile.uri)
  // never reads an incomplete or empty ciphertext file before flush finishes.
  await tempFile.write(ciphertextBytes);

  try {
    return await uploadMessageAttachment(
      conversationId,
      {
        uri: tempFile.uri,
        fileName: `${originalFileName || 'attachment'}.enc`,
        mimeType: 'application/octet-stream',
        byteSize: ciphertextBytes.byteLength,
      },
      onProgress
    );
  } finally {
    try {
      if (tempFile.exists) {
        tempFile.delete();
      }
    } catch {
      // Ignore temp cleanup failure
    }
  }
}

export const MAX_VOICE_BYTES = 10 * 1024 * 1024;

export async function sendVoiceMessage(
  conversationId: string,
  input: {
    uri: string;
    durationMs: number;
    mimeType?: string;
    replyToId?: string;
    clientMessageId?: string;
  },
  onProgress?: (percent: number) => void
): Promise<Message> {
  const fileRes = await fetch(input.uri);
  const blob = await fileRes.blob();
  if (blob.size <= 0) {
    throw new ApiError('Voice recording cannot be empty.', 400);
  }
  if (blob.size > MAX_VOICE_BYTES) {
    throw new ApiError('Voice recording exceeds maximum size of 10 MB.', 413);
  }

  const mimeType = input.mimeType || blob.type || 'audio/mp4';

  return new Promise((resolve, reject) => {
    const params = new URLSearchParams();
    params.set('durationMs', String(Math.max(0, Math.round(input.durationMs))));
    if (input.replyToId) {
      params.set('replyToId', input.replyToId);
    }
    if (input.clientMessageId) {
      params.set('clientMessageId', input.clientMessageId);
    }

    const url = `${API_BASE_URL}/conversations/${encodeURIComponent(
      conversationId
    )}/voice?${params.toString()}`;

    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);

    const token = getApiAccessToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    xhr.setRequestHeader('Content-Type', mimeType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(Math.min(95, Math.round((event.loaded / event.total) * 95)));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          success?: boolean;
          data?: Message;
          message?: string;
          code?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.data) {
          onProgress?.(100);
          resolve(parsed.data);
          return;
        }
        reject(
          new ApiError(
            parsed.message || `Voice upload failed (${xhr.status})`,
            xhr.status,
            parsed.code
          )
        );
      } catch {
        reject(new ApiError(`Voice upload failed (${xhr.status})`, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error during voice upload', 0, 'NETWORK_ERROR'));
    };

    xhr.send(blob);
  });
}
