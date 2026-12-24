import { API_BASE_URL } from '@/constants/api';
import type {
  PaginatedStatuses,
  PostEditQuota,
  StatusAuthor,
  StatusItem,
  StatusType,
} from '@/types/chat';
import { ApiError, apiRequest, getApiAccessToken } from './client';
import * as ImageManipulator from 'expo-image-manipulator';
import {
  buildImageResizeActions,
  MAX_UPLOAD_IMAGE_WIDTH,
} from '@/services/media/image-resize';
import { recordPostCreated } from '@/services/cache/profile-post-count';
import { applyCreatedPostToProfileCache } from '@/services/cache/profile-posts-cache';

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
  type?: StatusType;
  excludeMine?: boolean;
}): Promise<PaginatedStatuses<StatusItem>> {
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
  recordPostCreated(response.data.userId, response.data.id);
  applyCreatedPostToProfileCache(response.data);
  return response.data;
}

export async function createImageStatus(
  input: {
    uri: string;
    fileName: string;
    mimeType: string;
    width?: number;
    caption?: string;
    musicTrackId?: string;
    musicStartSeconds?: number;
    musicEndSeconds?: number;
  },
  onProgress?: (percent: number) => void
): Promise<StatusItem> {
  // Resize oversized images to max 1440px width before WebP compression,
  // stepping down quality until it fits the 4 MB status image limit.
  const compressQualities = [0.85, 0.65, 0.5, 0.35];
  let optimizedUri = input.uri;
  let optimizedMimeType = input.mimeType;
  let optimizedFileName = input.fileName;
  let blob: Blob | null = null;
  let detectedWidth = input.width;

  for (const quality of compressQualities) {
    try {
      const resizeActions = buildImageResizeActions(detectedWidth);
      let manipulated = await ImageManipulator.manipulateAsync(
        input.uri,
        resizeActions,
        {
          compress: quality,
          format: ImageManipulator.SaveFormat.WEBP,
        }
      );
      if (
        resizeActions.length === 0 &&
        manipulated.width > MAX_UPLOAD_IMAGE_WIDTH
      ) {
        detectedWidth = manipulated.width;
        manipulated = await ImageManipulator.manipulateAsync(
          input.uri,
          buildImageResizeActions(detectedWidth),
          {
            compress: quality,
            format: ImageManipulator.SaveFormat.WEBP,
          }
        );
      }
      const res = await fetch(manipulated.uri);
      const candidate = await res.blob();
      if (candidate.size <= MAX_STATUS_IMAGE_BYTES && candidate.size > 0) {
        optimizedUri = manipulated.uri;
        optimizedMimeType = 'image/webp';
        optimizedFileName = input.fileName.replace(/\.[^.]+$/, '') + '.webp';
        blob = candidate;
        break;
      }
    } catch {
      // Try the next quality level.
    }
  }

  // If no compressed version fits, fall back to the original when it is
  // already within the limit; otherwise refuse to upload.
  if (!blob) {
    try {
      const res = await fetch(input.uri);
      const original = await res.blob();
      if (original.size <= MAX_STATUS_IMAGE_BYTES && original.size > 0) {
        optimizedUri = input.uri;
        optimizedMimeType = input.mimeType;
        optimizedFileName = input.fileName;
        blob = original;
      }
    } catch {
      // Ignore; blob stays null and we error below.
    }
  }

  if (!blob || blob.size <= 0 || blob.size > MAX_STATUS_IMAGE_BYTES) {
    throw new ApiError(
      `Image exceeds maximum size of ${Math.round(
        MAX_STATUS_IMAGE_BYTES / (1024 * 1024)
      )} MB after compression.`,
      413
    );
  }

  return new Promise((resolve, reject) => {
    const params = new URLSearchParams();
    params.set('fileName', optimizedFileName || 'status.jpg');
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
    xhr.setRequestHeader('Content-Type', optimizedMimeType || blob.type || 'image/jpeg');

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
          recordPostCreated(parsed.data.userId, parsed.data.id);
          applyCreatedPostToProfileCache(parsed.data);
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

export async function editStatusCaption(
  statusId: string,
  caption: string | null
): Promise<{ status: StatusItem; editQuota: PostEditQuota }> {
  const response = await apiRequest<
    DataResponse<{ status: StatusItem; editQuota: PostEditQuota }>
  >(`/statuses/${encodeURIComponent(statusId)}`, {
    method: 'PATCH',
    body: { caption },
  });
  return response.data;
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
// Post video limits: up to 15 MB and 30 seconds per video.
// Enforced here before the backend authorize
// call, re-checked against the storage provider's response below, and
// sent to the backend (`/statuses/video/authorize` and `/statuses/video`)
// which enforces the same limits server-side.
export const MAX_STATUS_VIDEO_BYTES = 15 * 1024 * 1024;
export const MAX_STATUS_VIDEO_DURATION_SECONDS = 30;
export const MAX_STATUS_AUDIO_BYTES = 3 * 1024 * 1024;
export const MAX_STATUS_AUDIO_DURATION_SECONDS = 180;
/** Status images are compressed to WebP and must not exceed 4 MB. */
export const MAX_STATUS_IMAGE_BYTES = 4 * 1024 * 1024;

export type VideoStatusQuota = {
  limit: number;
  used: number;
  remaining: number;
};

type SignedStatusMediaUploadAuth = {
  uploadUrl: string;
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  publicId: string;
  deliveryType: 'upload';
  uploadToken: string;
};

type VideoStatusUploadAuth = SignedStatusMediaUploadAuth & {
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

function normalizeAudioMimeType(
  raw?: string | null,
  fileName?: string
): string {
  const lower = (raw ?? '').split(';')[0]?.trim().toLowerCase() || '';
  if (
    lower === 'audio/mpeg' ||
    lower === 'audio/mp3' ||
    lower === 'audio/mp4' ||
    lower === 'audio/x-m4a' ||
    lower === 'audio/m4a' ||
    lower === 'audio/aac' ||
    lower === 'audio/x-aac' ||
    lower === 'audio/wav' ||
    lower === 'audio/x-wav' ||
    lower === 'audio/wave' ||
    lower === 'audio/ogg' ||
    lower === 'audio/opus' ||
    lower === 'audio/webm' ||
    lower === 'audio/flac' ||
    lower === 'audio/x-flac' ||
    lower === 'audio/3gpp'
  ) {
    return lower;
  }
  const ext = (fileName ?? '').toLowerCase().split('.').pop();
  if (ext === 'mp3') return 'audio/mpeg';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'aac') return 'audio/aac';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'ogg') return 'audio/ogg';
  if (ext === 'opus') return 'audio/opus';
  if (ext === 'webm') return 'audio/webm';
  if (ext === 'flac') return 'audio/flac';
  if (ext === '3gp') return 'audio/3gpp';
  return 'audio/mp4';
}

type CloudinaryMediaUploadResult = {
  publicId: string;
  secureUrl: string;
  bytes: number;
  durationSeconds: number;
  width: number;
  height: number;
};

function uploadSignedMediaToCloudinary(
  auth: SignedStatusMediaUploadAuth,
  file: {
    uri: string;
    name: string;
    mimeType: string;
    fallbackByteSize: number;
    fallbackDurationSeconds: number;
    fallbackWidth?: number;
    fallbackHeight?: number;
    maxBytes: number;
    maxDurationSeconds: number;
    mediaLabel: 'Video' | 'Audio';
  },
  onProgress?: (percent: number) => void
): Promise<CloudinaryMediaUploadResult> {
  if (!auth.uploadUrl.includes('cloudinary.com')) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', auth.uploadUrl, true);
      xhr.setRequestHeader('Content-Type', file.mimeType);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0 && onProgress) {
          onProgress(
            Math.min(92, Math.max(5, Math.round((event.loaded / event.total) * 92)))
          );
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({
            publicId: `${auth.folder}/${auth.publicId}`,
            secureUrl: auth.uploadUrl.split('?')[0],
            bytes: Math.round(file.fallbackByteSize),
            durationSeconds: file.fallbackDurationSeconds,
            width: file.fallbackWidth ?? 0,
            height: file.fallbackHeight ?? 0,
          });
        } else {
          reject(
            new ApiError(
              `${file.mediaLabel} upload failed (${xhr.status})`,
              xhr.status
            )
          );
        }
      };

      xhr.onerror = () => {
        reject(
          new ApiError(
            `${file.mediaLabel} upload failed. Check your connection.`,
            0
          )
        );
      };

      xhr.send({
        uri: file.uri,
        name: file.name,
        type: file.mimeType,
      } as unknown as Blob);
    });
  }

  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('file', {
      uri: file.uri,
      name: file.name,
      type: file.mimeType,
    } as unknown as Blob);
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
          const uploadedBytes = parsed.bytes ?? Math.round(file.fallbackByteSize);
          const uploadedDuration =
            parsed.duration ?? file.fallbackDurationSeconds;
          if (uploadedBytes <= 0 || uploadedBytes > file.maxBytes) {
            reject(
              new ApiError(
                `${file.mediaLabel} exceeds maximum size of ${Math.round(file.maxBytes / (1024 * 1024))} MB.`,
                413
              )
            );
            return;
          }
          if (
            uploadedDuration <= 0 ||
            uploadedDuration > file.maxDurationSeconds
          ) {
            reject(
              new ApiError(
                `${file.mediaLabel} duration cannot exceed ${file.maxDurationSeconds} seconds.`,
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
            width: parsed.width ?? file.fallbackWidth ?? 720,
            height: parsed.height ?? file.fallbackHeight ?? 1280,
          });
          return;
        }
        reject(
          new ApiError(
            parsed.error?.message ||
              `${file.mediaLabel} upload failed (${xhr.status})`,
            xhr.status
          )
        );
      } catch {
        reject(
          new ApiError(
            `${file.mediaLabel} upload failed (${xhr.status})`,
            xhr.status
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(
        new ApiError(
          `Network error during ${file.mediaLabel.toLowerCase()} upload`,
          0,
          'NETWORK_ERROR'
        )
      );
    };

    xhr.send(form);
  });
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

  // Deliberately no quality/eager transforms in uploadSignedMediaToCloudinary
  // so video statuses upload and play at original quality.
  const uploaded = await uploadSignedMediaToCloudinary(
    auth,
    {
      uri: input.uri,
      name: safeName,
      mimeType,
      fallbackByteSize: input.byteSize,
      fallbackDurationSeconds: input.durationSeconds,
      fallbackWidth: input.width,
      fallbackHeight: input.height,
      maxBytes: MAX_STATUS_VIDEO_BYTES,
      maxDurationSeconds: MAX_STATUS_VIDEO_DURATION_SECONDS,
      mediaLabel: 'Video',
    },
    onProgress
  );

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
  recordPostCreated(createdRes.data.status.userId, createdRes.data.status.id);
  applyCreatedPostToProfileCache(createdRes.data.status);
  onProgress?.(100);
  return createdRes.data.status;
}

export async function createAudioStatus(
  input: {
    uri: string;
    fileName: string;
    mimeType?: string | null;
    byteSize: number;
    durationSeconds: number;
    caption?: string;
    waveform?: number[];
  },
  onProgress?: (percent: number) => void
): Promise<StatusItem> {
  if (input.byteSize <= 0 || input.byteSize > MAX_STATUS_AUDIO_BYTES) {
    throw new ApiError(
      `Audio exceeds maximum size of ${MAX_STATUS_AUDIO_BYTES / (1024 * 1024)} MB.`,
      413
    );
  }
  if (
    input.durationSeconds <= 0 ||
    input.durationSeconds > MAX_STATUS_AUDIO_DURATION_SECONDS
  ) {
    throw new ApiError(
      `Audio duration cannot exceed ${MAX_STATUS_AUDIO_DURATION_SECONDS} seconds.`,
      400
    );
  }

  const safeName = input.fileName || `audio-${Date.now()}.m4a`;
  const mimeType = normalizeAudioMimeType(input.mimeType, safeName);

  const authRes = await apiRequest<DataResponse<SignedStatusMediaUploadAuth>>(
    '/statuses/audio/authorize',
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

  const uploaded = await uploadSignedMediaToCloudinary(
    auth,
    {
      uri: input.uri,
      name: safeName,
      mimeType,
      fallbackByteSize: input.byteSize,
      fallbackDurationSeconds: input.durationSeconds,
      maxBytes: MAX_STATUS_AUDIO_BYTES,
      maxDurationSeconds: MAX_STATUS_AUDIO_DURATION_SECONDS,
      mediaLabel: 'Audio',
    },
    onProgress
  );

  onProgress?.(95);
  const createdRes = await apiRequest<DataResponse<StatusItem>>(
    '/statuses/audio',
    {
      method: 'POST',
      body: {
        uploadToken: auth.uploadToken,
        publicId: uploaded.publicId,
        secureUrl: uploaded.secureUrl,
        bytes: Math.round(uploaded.bytes),
        durationSeconds: Number(uploaded.durationSeconds.toFixed(2)),
        mimeType,
        fileName: safeName,
        caption: input.caption?.trim() || undefined,
        ...(input.waveform && input.waveform.length >= 4
          ? { waveform: input.waveform }
          : {}),
      },
    }
  );
  recordPostCreated(createdRes.data.userId, createdRes.data.id);
  applyCreatedPostToProfileCache(createdRes.data);
  onProgress?.(100);
  return createdRes.data;
}
