import { API_BASE_URL } from '@/constants/api';
import type {
  PaginatedStatuses,
  StatusAuthor,
  StatusItem,
} from '@/types/chat';
import { ApiError, apiRequest, getApiAccessToken } from './client';

type DataResponse<T> = {
  success: boolean;
  data: T;
};

type PaginatedStatusesResponse = {
  success: boolean;
  data: StatusItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

export function resolveStatusMediaUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const normalized = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
  return `${API_BASE_URL}${normalized}`;
}

export async function getPublicStatuses(params?: {
  page?: number;
  limit?: number;
  userId?: string;
  type?: 'text' | 'image' | 'video';
  excludeMine?: boolean;
}): Promise<PaginatedStatuses> {
  const response = await apiRequest<PaginatedStatusesResponse>('/statuses', {
    method: 'GET',
    query: {
      page: params?.page ?? 1,
      limit: params?.limit ?? 10,
      userId: params?.userId,
      type: params?.type,
      excludeMine: params?.excludeMine ? 'true' : undefined,
    },
  });

  return {
    items: response.data,
    pagination: response.pagination,
  };
}

export async function getStatusById(statusId: string): Promise<StatusItem> {
  const response = await apiRequest<DataResponse<StatusItem>>(
    `/statuses/${encodeURIComponent(statusId)}`,
    { method: 'GET' }
  );
  return response.data;
}

export async function getMyStatuses(): Promise<StatusItem[]> {
  const response = await apiRequest<DataResponse<StatusItem[]>>('/statuses/me', {
    method: 'GET',
  });
  return response.data;
}

export type StatusReactionUser = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
};

export type StatusReactionLiker = {
  user: StatusReactionUser;
  reaction: string;
  reactedAt: string;
};

export type PaginatedStatusReactions = {
  items: StatusReactionLiker[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

type PaginatedStatusReactionsResponse = {
  success: boolean;
  data: StatusReactionLiker[];
  pagination: PaginatedStatusReactions['pagination'];
};

/**
 * Owner-only liker list for one status (backend enforces ownership with
 * 403 STATUS_REACTION_FORBIDDEN for everyone else).
 */
export async function getStatusReactions(
  statusId: string,
  page = 1,
  limit = 30
): Promise<PaginatedStatusReactions> {
  const response = await apiRequest<PaginatedStatusReactionsResponse>(
    `/statuses/${encodeURIComponent(statusId)}/reactions`,
    { method: 'GET', query: { page, limit } }
  );
  return {
    items: response.data,
    pagination: response.pagination,
  };
}

export async function createTextStatus(input: {
  textContent: string;
  backgroundColor?: string;
  musicTrackId?: string;
  musicStartSeconds?: number;
  musicEndSeconds?: number;
}): Promise<StatusItem> {
  const response = await apiRequest<DataResponse<StatusItem>>('/statuses', {
    method: 'POST',
    body: input,
  });
  return response.data;
}

export async function createImageStatus(
  input: {
    uri: string;
    fileName: string;
    mimeType: string;
    caption?: string;
    musicTrackId?: string;
    musicStartSeconds?: number;
    musicEndSeconds?: number;
  },
  onProgress?: (percent: number) => void
): Promise<StatusItem> {
  const fileRes = await fetch(input.uri);
  const blob = await fileRes.blob();

  return new Promise((resolve, reject) => {
    const params = new URLSearchParams();
    params.set('fileName', input.fileName || 'status.jpg');
    if (input.caption?.trim()) {
      params.set('caption', input.caption.trim());
    }
    if (input.musicTrackId) {
      params.set('musicTrackId', input.musicTrackId);
      if (typeof input.musicStartSeconds === 'number') {
        params.set('musicStartSeconds', String(input.musicStartSeconds));
      }
      if (typeof input.musicEndSeconds === 'number') {
        params.set('musicEndSeconds', String(input.musicEndSeconds));
      }
    }

    const url = `${API_BASE_URL}/statuses/image?${params.toString()}`;
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);

    const token = getApiAccessToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    xhr.setRequestHeader('Content-Type', input.mimeType || blob.type || 'image/jpeg');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(Math.min(95, Math.round((event.loaded / event.total) * 95)));
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          success?: boolean;
          data?: StatusItem;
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
            parsed.message || `Status upload failed (${xhr.status})`,
            xhr.status,
            parsed.code
          )
        );
      } catch {
        reject(new ApiError(`Status upload failed (${xhr.status})`, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error during status upload', 0, 'NETWORK_ERROR'));
    };

    xhr.send(blob);
  });
}

export async function deleteStatus(statusId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/statuses/${encodeURIComponent(statusId)}`,
    { method: 'DELETE' }
  );
}

/**
 * Reposts a status to the current user's feed. Returns the newly created
 * repost when the backend provides one (older/proxied responses may only
 * confirm success, in which case `status` is null and callers should just
 * confirm the action without inserting a post).
 */
export async function repostStatus(
  statusId: string
): Promise<{ status: StatusItem | null }> {
  const response = await apiRequest<
    DataResponse<{ status?: StatusItem } | StatusItem>
  >(`/statuses/${encodeURIComponent(statusId)}/repost`, {
    method: 'POST',
    body: {},
  });
  const data = response.data as
    | { status?: StatusItem }
    | StatusItem
    | null
    | undefined;
  if (data && typeof data === 'object') {
    if ('status' in data && data.status?.id) {
      return { status: data.status };
    }
    const candidate = data as StatusItem;
    if (candidate.id && candidate.type) {
      return { status: candidate };
    }
  }
  return { status: null };
}

export type DaySummaryDay = StatusItem & { viewedByMe: boolean };

export type DaySummaryAuthor = {
  author: StatusAuthor;
  latestCreatedAt: string;
  dayCount: number;
  hasUnviewed: boolean;
  days: DaySummaryDay[];
};

/**
 * Lightweight active-Day summary for the Home story strip: authors with
 * unexpired text/image statuses in the last 24h (including the viewer),
 * with per-day viewed flags. Metadata/URLs only — no media bytes.
 */
export async function getActiveDaySummary(): Promise<DaySummaryAuthor[]> {
  const response = await apiRequest<DataResponse<DaySummaryAuthor[]>>(
    '/statuses/days/summary',
    { method: 'GET' }
  );
  return response.data;
}

/**
 * Records that the current user viewed a status in the Day viewer so the
 * strip ring state persists across devices (backend status_views).
 */
export async function markStatusViewed(statusId: string): Promise<void> {
  await apiRequest<DataResponse<unknown>>(
    `/statuses/${encodeURIComponent(statusId)}/view`,
    { method: 'POST', body: {} }
  );
}

export async function shareStatus(
  statusId: string,
  conversationIds: string[]
): Promise<{ status: StatusItem; conversationIds: string[] }> {
  const response = await apiRequest<
    DataResponse<{ status: StatusItem; conversationIds: string[] }>
  >(`/statuses/${encodeURIComponent(statusId)}/share`, {
    method: 'POST',
    body: { conversationIds },
  });
  return response.data;
}

export async function toggleStatusReaction(
  statusId: string,
  reacted?: boolean
): Promise<{
  statusId: string;
  reactionCount: number;
  reactedByMe: boolean;
}> {
  const response = await apiRequest<
    DataResponse<{
      statusId: string;
      reactionCount: number;
      reactedByMe: boolean;
    }>
  >(`/statuses/${encodeURIComponent(statusId)}/reaction`, {
    method: 'POST',
    body: typeof reacted === 'boolean' ? { reacted } : {},
  });
  return response.data;
}

// Post video limits: up to 50 MB and 60 seconds per video, with no daily
// upload count restriction. Enforced here before the backend authorize
// call, re-checked against the storage provider's response below, and
// sent to the backend (`/statuses/video/authorize` and `/statuses/video`)
// which enforces the same limits server-side.
export const MAX_STATUS_VIDEO_BYTES = 52428800;
export const MAX_STATUS_VIDEO_DURATION_SECONDS = 60;

export type VideoStatusQuota = {
  limit: number;
  used: number;
  remaining: number;
};

type VideoStatusUploadAuth = {
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  deliveryType: 'upload';
  uploadToken: string;
  quota: VideoStatusQuota;
};

export async function getVideoStatusQuota(): Promise<VideoStatusQuota> {
  const response = await apiRequest<DataResponse<VideoStatusQuota>>(
    '/statuses/video/quota',
    { method: 'GET' }
  );
  return response.data;
}

function normalizeVideoMimeType(raw?: string | null, fileName?: string): string {
  const lower = (raw ?? '').trim().toLowerCase();
  if (
    lower === 'video/mp4' ||
    lower === 'video/webm' ||
    lower === 'video/quicktime' ||
    lower === 'video/x-m4v' ||
    lower === 'video/3gpp'
  ) {
    return lower;
  }
  const ext = (fileName ?? '').toLowerCase().split('.').pop();
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'webm') return 'video/webm';
  if (ext === 'm4v') return 'video/x-m4v';
  if (ext === '3gp') return 'video/3gpp';
  return 'video/mp4';
}

export async function createVideoStatus(
  input: {
    uri: string;
    fileName: string;
    mimeType?: string | null;
    byteSize: number;
    durationSeconds: number;
    width?: number;
    height?: number;
    caption?: string;
    musicTrackId?: string;
    musicStartSeconds?: number;
    musicEndSeconds?: number;
  },
  onProgress?: (percent: number) => void
): Promise<StatusItem> {
  if (input.byteSize <= 0 || input.byteSize > MAX_STATUS_VIDEO_BYTES) {
    throw new ApiError(
      `Video exceeds maximum size of ${MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB.`,
      413
    );
  }
  if (
    input.durationSeconds <= 0 ||
    input.durationSeconds > MAX_STATUS_VIDEO_DURATION_SECONDS
  ) {
    throw new ApiError(
      `Video duration cannot exceed ${MAX_STATUS_VIDEO_DURATION_SECONDS} seconds.`,
      400
    );
  }

  const safeName = input.fileName || `status-${Date.now()}.mp4`;
  const mimeType = normalizeVideoMimeType(input.mimeType, safeName);

  const authRes = await apiRequest<DataResponse<VideoStatusUploadAuth>>(
    '/statuses/video/authorize',
    {
      method: 'POST',
      body: {
        fileName: safeName,
        mimeType,
        byteSize: Math.round(input.byteSize),
        durationSeconds: Number(input.durationSeconds.toFixed(2)),
      },
    }
  );
  const auth = authRes.data;
  onProgress?.(5);

  const uploaded = await new Promise<{
    publicId: string;
    secureUrl: string;
    bytes: number;
    durationSeconds: number;
    width: number;
    height: number;
  }>((resolve, reject) => {
    const form = new FormData();
    form.append('file', {
      uri: input.uri,
      name: safeName,
      type: mimeType,
    } as unknown as Blob);
    // Deliberately no `quality`, `eager`, or transformation parameters:
    // the signed upload stores the picked file exactly as-is, so the
    // original resolution/bitrate is preserved end-to-end (the returned
    // `secure_url` is then played back directly, with no delivery-time
    // downscaling transformation applied in this client).
    form.append('api_key', auth.apiKey);
    form.append('timestamp', String(auth.timestamp));
    form.append('signature', auth.signature);
    form.append('folder', auth.folder);
    form.append('public_id', auth.publicId);
    form.append('type', auth.deliveryType);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', auth.uploadUrl, true);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(
          Math.min(92, Math.max(5, Math.round((event.loaded / event.total) * 92)))
        );
      }
    };

    xhr.onload = () => {
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          public_id?: string;
          secure_url?: string;
          bytes?: number;
          duration?: number;
          width?: number;
          height?: number;
          error?: { message?: string };
        };
        if (xhr.status >= 200 && xhr.status < 300 && parsed.secure_url) {
          const uploadedBytes = parsed.bytes ?? Math.round(input.byteSize);
          const uploadedDuration =
            parsed.duration ?? input.durationSeconds;
          // Re-check the provider-reported size/duration against the
          // limits instead of silently clamping them: an over-limit
          // upload must fail here rather than be recorded as in-limit.
          if (uploadedBytes <= 0 || uploadedBytes > MAX_STATUS_VIDEO_BYTES) {
            reject(
              new ApiError(
                `Video exceeds maximum size of ${MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB.`,
                413
              )
            );
            return;
          }
          if (
            uploadedDuration <= 0 ||
            uploadedDuration > MAX_STATUS_VIDEO_DURATION_SECONDS
          ) {
            reject(
              new ApiError(
                `Video duration cannot exceed ${MAX_STATUS_VIDEO_DURATION_SECONDS} seconds.`,
                400
              )
            );
            return;
          }
          resolve({
            publicId: parsed.public_id || `${auth.folder}/${auth.publicId}`,
            secureUrl: parsed.secure_url,
            bytes: uploadedBytes,
            durationSeconds: uploadedDuration,
            width: parsed.width ?? input.width ?? 720,
            height: parsed.height ?? input.height ?? 1280,
          });
          return;
        }
        reject(
          new ApiError(
            parsed.error?.message || `Video upload failed (${xhr.status})`,
            xhr.status
          )
        );
      } catch {
        reject(new ApiError(`Video upload failed (${xhr.status})`, xhr.status));
      }
    };

    xhr.onerror = () => {
      reject(new ApiError('Network error during video upload', 0, 'NETWORK_ERROR'));
    };

    xhr.send(form);
  });

  onProgress?.(95);
  const createdRes = await apiRequest<
    DataResponse<{ status: StatusItem; quota: VideoStatusQuota }>
  >('/statuses/video', {
    method: 'POST',
    body: {
      uploadToken: auth.uploadToken,
      publicId: uploaded.publicId,
      secureUrl: uploaded.secureUrl,
      bytes: Math.round(uploaded.bytes),
      durationSeconds: Number(uploaded.durationSeconds.toFixed(2)),
      width: Math.max(1, Math.round(uploaded.width)),
      height: Math.max(1, Math.round(uploaded.height)),
      mimeType,
      caption: input.caption?.trim() || undefined,
      ...(input.musicTrackId
        ? {
            musicTrackId: input.musicTrackId,
            musicStartSeconds: input.musicStartSeconds,
            musicEndSeconds: input.musicEndSeconds,
          }
        : {}),
    },
  });
  onProgress?.(100);
  return createdRes.data.status;
}
