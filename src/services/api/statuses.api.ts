import { API_BASE_URL } from '@/constants/api';
import type {
  PaginatedStatuses,
  PostEditQuota,
  StatusItem,
  StatusType,
} from '@/types/chat';
import { ApiError, apiRequest, getApiAccessToken } from './client';
import { File } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import {
  buildImageResizeActions,
  MAX_UPLOAD_IMAGE_WIDTH,
} from '@/services/media/image-resize';
import { recordPostCreated } from '@/services/cache/profile-post-count';
import { applyCreatedPostToProfileCache } from '@/services/cache/profile-posts-cache';
import { persistCachedMediaFile } from '@/services/cache/offline-cache';
import { statusVideoThumbKey } from '@/services/media/status-media-urls';
import {
  deleteTempThumbnailFile,
  setCachedVideoThumbnailMeta,
} from '@/services/media/video-meta';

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

export async function createTextStatus(input: {
  textContent: string;
  backgroundColor?: string;
  spaceId?: string | null;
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
    spaceId?: string | null;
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
    if (input.spaceId) {
      params.set('spaceId', input.spaceId);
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

// Post video limits: up to 15 MB and 60 seconds per video.
// Enforced here before the backend authorize
// call, re-checked against the storage provider's response below, and
// sent to the backend (`/statuses/video/authorize` and `/statuses/video`)
// which enforces the same limits server-side.
export const MAX_STATUS_VIDEO_BYTES = 15 * 1024 * 1024;
export const MAX_STATUS_VIDEO_DURATION_SECONDS = 60;
export const MAX_STATUS_AUDIO_BYTES = 3 * 1024 * 1024;
export const MAX_STATUS_AUDIO_DURATION_SECONDS = 180;
/** Status images are compressed to WebP and must not exceed 4 MB. */
export const MAX_STATUS_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_STATUS_VIDEO_PREVIEW_BYTES = 250 * 1024;
const PREVIEW_UPLOAD_TIMEOUT_MS = 8_000;

type SignedStatusVideoPreviewUploadAuth = {
  uploadUrl: string;
  publicId: string;
  objectKey: string;
  uploadToken: string;
  contentType: 'image/webp';
  maxBytes: number;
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
  preview?: SignedStatusVideoPreviewUploadAuth;
};

function uploadVideoPreviewToB2(
  uploadUrl: string,
  fileUri: string,
  contentType: string
): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.timeout = PREVIEW_UPLOAD_TIMEOUT_MS;
    xhr.setRequestHeader('Content-Type', contentType);

    xhr.onload = () => {
      const ok = xhr.status >= 200 && xhr.status < 300;
      if (!ok) {
        console.warn(`[createVideoStatus] preview PUT failed with status ${xhr.status}`);
      }
      resolve(ok);
    };
    xhr.onerror = () => {
      console.warn('[createVideoStatus] preview PUT failed due to network error');
      resolve(false);
    };
    xhr.ontimeout = () => {
      console.warn('[createVideoStatus] preview PUT timed out');
      resolve(false);
    };

    try {
      xhr.send({
        uri: fileUri,
        name: 'preview.webp',
        type: contentType,
      } as unknown as Blob);
    } catch (err) {
      console.warn('[createVideoStatus] preview PUT send threw:', err);
      resolve(false);
    }
  });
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
    /** Optional locally generated WebP thumbnail URI (never uploaded). */
    thumbnailUri?: string | null;
    thumbnailAspectRatio?: number | null;
    spaceId?: string | null;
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

  let previewByteSize: number | undefined;
  if (input.thumbnailUri) {
    try {
      const thumbFile = new File(input.thumbnailUri);
      const size = thumbFile.exists ? thumbFile.size || 0 : 0;
      if (size > 0 && size <= MAX_STATUS_VIDEO_PREVIEW_BYTES) {
        previewByteSize = Math.round(size);
      } else {
        console.warn(
          `[createVideoStatus] skipping invalid local preview file (exists=${thumbFile.exists}, size=${size})`
        );
      }
    } catch (err) {
      console.warn('[createVideoStatus] failed to inspect local preview file:', err);
      previewByteSize = undefined;
    }
  }

  const authRes = await apiRequest<DataResponse<SignedStatusMediaUploadAuth>>(
    '/statuses/video/authorize',
    {
      method: 'POST',
      body: {
        fileName: safeName,
        mimeType,
        byteSize: Math.round(input.byteSize),
        durationSeconds: Number(input.durationSeconds.toFixed(2)),
        ...(previewByteSize ? { previewByteSize } : {}),
      },
    }
  );
  const auth = authRes.data;
  onProgress?.(5);

  // Upload the original video directly to B2 once at original quality.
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

  // Best-effort direct B2 PUT for the small WebP preview (never through backend).
  // A failed preview upload must never block creating the video status.
  let attachedPreview: {
    previewPublicId: string;
    previewUploadToken: string;
  } | null = null;
  if (
    input.thumbnailUri &&
    previewByteSize &&
    auth.preview?.uploadUrl &&
    auth.preview.objectKey &&
    auth.preview.uploadToken
  ) {
    try {
      const ok = await uploadVideoPreviewToB2(
        auth.preview.uploadUrl,
        input.thumbnailUri,
        auth.preview.contentType || 'image/webp'
      );
      if (ok) {
        attachedPreview = {
          previewPublicId: auth.preview.objectKey,
          previewUploadToken: auth.preview.uploadToken,
        };
      }
    } catch {
      attachedPreview = null;
    }
  }

  onProgress?.(95);
  const createdRes = await apiRequest<DataResponse<StatusItem>>(
    '/statuses/video',
    {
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
        ...(attachedPreview ?? {}),
        ...(input.spaceId ? { spaceId: input.spaceId } : {}),
      },
    }
  );
  if (input.thumbnailUri) {
    try {
      const expiresAtMs = Date.parse(createdRes.data.expiresAt);
      const persistedThumbUri = await persistCachedMediaFile({
        key: statusVideoThumbKey(createdRes.data.id),
        sourceUri: input.thumbnailUri,
        kind: 'image',
        scope: 'status',
        fileName: `thumb-${createdRes.data.id}.webp`,
        expiresAt: Number.isFinite(expiresAtMs) ? expiresAtMs : null,
      });
      if (persistedThumbUri) {
        const aspectRatio =
          input.thumbnailAspectRatio ??
          (uploaded.width > 0 && uploaded.height > 0
            ? uploaded.width / uploaded.height
            : null);
        if (createdRes.data.videoUrl) {
          setCachedVideoThumbnailMeta(createdRes.data.videoUrl, {
            thumbnailUri: persistedThumbUri,
            aspectRatio,
          });
        }
        setCachedVideoThumbnailMeta(input.uri, {
          thumbnailUri: persistedThumbUri,
          aspectRatio,
        });
      }
    } catch {
      // Never block video posting if local thumbnail persistence fails.
    } finally {
      deleteTempThumbnailFile(input.thumbnailUri);
    }
  }
  recordPostCreated(createdRes.data.userId, createdRes.data.id);
  applyCreatedPostToProfileCache(createdRes.data);
  onProgress?.(100);
  return createdRes.data;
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
    spaceId?: string | null;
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
        ...(input.spaceId ? { spaceId: input.spaceId } : {}),
      },
    }
  );
  recordPostCreated(createdRes.data.userId, createdRes.data.id);
  applyCreatedPostToProfileCache(createdRes.data);
  onProgress?.(100);
  return createdRes.data;
}
