import * as ImageManipulator from 'expo-image-manipulator';
import {
  buildImageResizeActions,
  MAX_UPLOAD_IMAGE_WIDTH,
} from '@/services/media/image-resize';
import { API_BASE_URL } from '@/constants/api';
import type {
  SparkContribution,
  SparkContributionsPage,
  SparkCursorPage,
  SparkItem,
} from '@/types/chat';
import { ApiError, apiRequest } from './client';

export { ApiError };

type DataResponse<T> = {
  success: boolean;
  data: T;
};

export const MAX_SPARK_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_SPARK_AUDIO_BYTES = 25 * 1024 * 1024;
export const MAX_SPARK_AUDIO_DURATION_SECONDS = 300;
export const MAX_SPARK_CAPTION_LENGTH = 700;

export type SparkUploadKind = 'image' | 'audio';

export interface SparkUploadAuth {
  uploadUrl: string;
  folder: string;
  publicId: string;
  uploadToken: string;
  publicUrl: string;
  maxBytes: number;
  kind: SparkUploadKind;
}

export interface SparkContributionResult {
  contribution: SparkContribution;
  contributionCount: number;
}

export function resolveSparkMediaUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const normalized = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
  return `${API_BASE_URL}${normalized}`;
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

function normalizeImageMimeType(
  raw?: string | null,
  fileName?: string
): string {
  const lower = (raw ?? '').split(';')[0]?.trim().toLowerCase() || '';
  if (
    lower === 'image/jpeg' ||
    lower === 'image/jpg' ||
    lower === 'image/png' ||
    lower === 'image/webp' ||
    lower === 'image/gif' ||
    lower === 'image/heic' ||
    lower === 'image/heif'
  ) {
    return lower;
  }
  const ext = (fileName ?? '').toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'heic' || ext === 'heif') return 'image/heic';
  return 'image/jpeg';
}

async function readFileSize(uri: string): Promise<number> {
  try {
    const response = await fetch(uri);
    const blob = await response.blob();
    return blob.size;
  } catch {
    return 0;
  }
}

function uploadToSignedUrl(
  auth: SparkUploadAuth,
  file: { uri: string; name: string; mimeType: string },
  onProgress?: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', auth.uploadUrl, true);
    xhr.setRequestHeader('Content-Type', file.mimeType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0 && onProgress) {
        onProgress(
          Math.min(90, Math.max(5, Math.round((event.loaded / event.total) * 90)))
        );
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      reject(
        new ApiError(
          `${auth.kind === 'image' ? 'Image' : 'Audio'} upload failed (${xhr.status})`,
          xhr.status
        )
      );
    };

    xhr.onerror = () => {
      reject(
        new ApiError(
          'Network error during media upload. Check your connection.',
          0,
          'NETWORK_ERROR'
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

function normalizeSparkItem(raw: unknown): SparkItem {
  const item = raw as Partial<SparkItem> & Record<string, unknown>;
  const caption =
    typeof item.caption === 'string' ? item.caption : null;
  const createdAt =
    typeof item.createdAt === 'string'
      ? item.createdAt
      : new Date().toISOString();
  return {
    ...(item as unknown as SparkItem),
    id: String(item.id),
    userId: String(item.userId),
    type: item.type === 'audio' ? 'audio' : 'image',
    caption,
    textContent: caption,
    backgroundColor: null,
    expiresAt: createdAt,
    visibility: 'public',
    reactionCount: 0,
    commentCount: 0,
    reactedByMe: false,
    music: null,
    contributionCount: Number(item.contributionCount ?? 0),
    contributedByMe: Boolean(item.contributedByMe),
  } as SparkItem;
}

export async function getSparkFeed(params?: {
  cursor?: string | null;
  limit?: number;
  userIds?: string[];
}): Promise<SparkCursorPage<SparkItem>> {
  const response = await apiRequest<DataResponse<SparkCursorPage<SparkItem>>>(
    '/sparks/feed',
    {
      method: 'GET',
      cache: 'no-store',
      query: {
        cursor: params?.cursor ? params.cursor : undefined,
        limit: params?.limit ?? 10,
        userIds: params?.userIds?.length ? params.userIds.join(',') : undefined,
      },
    }
  );
  return {
    items: Array.isArray(response.data?.items)
      ? response.data.items.map(normalizeSparkItem)
      : [],
    nextCursor: response.data?.nextCursor ?? null,
    hasMore: Boolean(response.data?.hasMore),
  };
}

export async function getSpark(sparkId: string): Promise<SparkItem> {
  const response = await apiRequest<DataResponse<SparkItem>>(
    `/sparks/${encodeURIComponent(sparkId)}`,
    { method: 'GET' }
  );
  return normalizeSparkItem(response.data);
}

export async function getSparkContributions(
  sparkId: string,
  params?: { cursor?: string | null; limit?: number }
): Promise<SparkContributionsPage> {
  const response = await apiRequest<DataResponse<SparkContributionsPage>>(
    `/sparks/${encodeURIComponent(sparkId)}/contributions`,
    {
      method: 'GET',
      query: {
        cursor: params?.cursor ? params.cursor : undefined,
        limit: params?.limit ?? 20,
      },
    }
  );
  return {
    items: Array.isArray(response.data?.items)
      ? response.data.items
      : [],
    nextCursor: response.data?.nextCursor ?? null,
    hasMore: Boolean(response.data?.hasMore),
    totalContributions: Number(response.data?.totalContributions ?? 0),
  };
}

export async function authorizeSparkUpload(input: {
  kind: SparkUploadKind;
  fileName: string;
  mimeType: string;
  byteSize: number;
  durationSeconds?: number;
}): Promise<SparkUploadAuth> {
  const response = await apiRequest<DataResponse<SparkUploadAuth>>(
    '/sparks/authorize',
    { method: 'POST', body: input }
  );
  return response.data;
}

export async function createSpark(
  input: {
    uri: string;
    fileName: string;
    mimeType: string;
    caption?: string;
    durationSeconds?: number;
    waveform?: number[];
  },
  onProgress?: (percent: number) => void
): Promise<SparkItem> {
  const kind: SparkUploadKind = input.mimeType.startsWith('image/')
    ? 'image'
    : 'audio';

  let uri = input.uri;
  let fileName = input.fileName;
  let mimeType = input.mimeType;
  let byteSize = await readFileSize(uri);

  if (kind === 'image') {
    try {
      let manipulated = await ImageManipulator.manipulateAsync(uri, [], {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.WEBP,
      });
      if (manipulated.width > MAX_UPLOAD_IMAGE_WIDTH) {
        manipulated = await ImageManipulator.manipulateAsync(
          uri,
          buildImageResizeActions(manipulated.width),
          {
            compress: 0.85,
            format: ImageManipulator.SaveFormat.WEBP,
          }
        );
      }
      uri = manipulated.uri;
      mimeType = 'image/webp';
      fileName = fileName.replace(/\.[^.]+$/, '') + '.webp';
      byteSize = await readFileSize(uri);
    } catch (error) {
      console.warn('Spark image optimization failed, using original:', error);
      mimeType = normalizeImageMimeType(input.mimeType, input.fileName);
      byteSize = await readFileSize(uri);
    }
  } else {
    mimeType = normalizeAudioMimeType(input.mimeType, input.fileName);
    byteSize = await readFileSize(uri);
  }

  if (byteSize <= 0) {
    throw new ApiError('Could not read the selected media file.', 0, 'EMPTY_MEDIA');
  }

  const auth = await authorizeSparkUpload({
    kind,
    fileName,
    mimeType,
    byteSize,
    durationSeconds: kind === 'audio' ? input.durationSeconds : undefined,
  });
  onProgress?.(8);

  await uploadToSignedUrl(
    auth,
    { uri, name: fileName, mimeType },
    onProgress
  );
  onProgress?.(92);

  const response = await apiRequest<DataResponse<SparkItem>>('/sparks', {
    method: 'POST',
    body: {
      uploadToken: auth.uploadToken,
      publicId: auth.publicId,
      secureUrl: auth.publicUrl,
      bytes: byteSize,
      mimeType,
      caption: input.caption?.trim() || undefined,
      ...(kind === 'audio'
        ? {
            durationSeconds: input.durationSeconds,
            waveform: input.waveform,
          }
        : {}),
    },
  });
  onProgress?.(100);
  return normalizeSparkItem(response.data);
}

export async function authorizeSparkContribution(
  sparkId: string,
  input: {
    kind: SparkUploadKind;
    fileName: string;
    mimeType: string;
    byteSize: number;
    durationSeconds?: number;
  }
): Promise<SparkUploadAuth> {
  const response = await apiRequest<DataResponse<SparkUploadAuth>>(
    `/sparks/${encodeURIComponent(sparkId)}/contributions/authorize`,
    { method: 'POST', body: input }
  );
  return response.data;
}

export async function createSparkContribution(
  sparkId: string,
  input: {
    uri: string;
    fileName: string;
    mimeType: string;
    durationSeconds?: number;
    waveform?: number[];
  },
  onProgress?: (percent: number) => void
): Promise<SparkContributionResult> {
  const kind: SparkUploadKind = input.mimeType.startsWith('image/')
    ? 'image'
    : 'audio';

  let uri = input.uri;
  let fileName = input.fileName;
  let mimeType = input.mimeType;
  let byteSize = await readFileSize(uri);

  if (kind === 'image') {
    try {
      let manipulated = await ImageManipulator.manipulateAsync(uri, [], {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.WEBP,
      });
      if (manipulated.width > MAX_UPLOAD_IMAGE_WIDTH) {
        manipulated = await ImageManipulator.manipulateAsync(
          uri,
          buildImageResizeActions(manipulated.width),
          {
            compress: 0.85,
            format: ImageManipulator.SaveFormat.WEBP,
          }
        );
      }
      uri = manipulated.uri;
      mimeType = 'image/webp';
      fileName = fileName.replace(/\.[^.]+$/, '') + '.webp';
      byteSize = await readFileSize(uri);
    } catch (error) {
      console.warn(
        'Contribution image optimization failed, using original:',
        error
      );
      mimeType = normalizeImageMimeType(input.mimeType, input.fileName);
      byteSize = await readFileSize(uri);
    }
  } else {
    mimeType = normalizeAudioMimeType(input.mimeType, input.fileName);
    byteSize = await readFileSize(uri);
  }

  if (byteSize <= 0) {
    throw new ApiError('Could not read the selected media file.', 0, 'EMPTY_MEDIA');
  }

  const auth = await authorizeSparkContribution(sparkId, {
    kind,
    fileName,
    mimeType,
    byteSize,
    durationSeconds: kind === 'audio' ? input.durationSeconds : undefined,
  });
  onProgress?.(8);

  await uploadToSignedUrl(auth, { uri, name: fileName, mimeType }, onProgress);
  onProgress?.(92);

  const response = await apiRequest<DataResponse<SparkContributionResult>>(
    `/sparks/${encodeURIComponent(sparkId)}/contributions`,
    {
      method: 'POST',
      body: {
        uploadToken: auth.uploadToken,
        publicId: auth.publicId,
        secureUrl: auth.publicUrl,
        bytes: byteSize,
        mimeType,
        ...(kind === 'audio'
          ? {
              durationSeconds: input.durationSeconds,
              waveform: input.waveform,
            }
          : {}),
      },
    }
  );
  onProgress?.(100);
  return response.data;
}

export async function authorizeStatusSparkUpload(
  statusId: string,
  input: {
    kind: SparkUploadKind;
    fileName: string;
    mimeType: string;
    byteSize: number;
    durationSeconds?: number;
  }
): Promise<SparkUploadAuth> {
  const response = await apiRequest<DataResponse<SparkUploadAuth>>(
    `/statuses/${encodeURIComponent(statusId)}/sparks/authorize`,
    { method: 'POST', body: input }
  );
  return response.data;
}

export async function createStatusSpark(
  statusId: string,
  input: {
    uri: string;
    fileName: string;
    mimeType: string;
    caption?: string;
    durationSeconds?: number;
    waveform?: number[];
  },
  onProgress?: (percent: number) => void
): Promise<{ spark: SparkItem; contributionCount: number }> {
  const kind: SparkUploadKind = input.mimeType.startsWith('image/')
    ? 'image'
    : 'audio';

  let uri = input.uri;
  let fileName = input.fileName;
  let mimeType = input.mimeType;
  let byteSize = await readFileSize(uri);

  if (kind === 'image') {
    try {
      let manipulated = await ImageManipulator.manipulateAsync(uri, [], {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.WEBP,
      });
      if (manipulated.width > MAX_UPLOAD_IMAGE_WIDTH) {
        manipulated = await ImageManipulator.manipulateAsync(
          uri,
          buildImageResizeActions(manipulated.width),
          {
            compress: 0.85,
            format: ImageManipulator.SaveFormat.WEBP,
          }
        );
      }
      uri = manipulated.uri;
      mimeType = 'image/webp';
      fileName = fileName.replace(/\.[^.]+$/, '') + '.webp';
      byteSize = await readFileSize(uri);
    } catch (error) {
      console.warn('Status spark image optimization failed, using original:',
        error);
      mimeType = normalizeImageMimeType(input.mimeType, input.fileName);
      byteSize = await readFileSize(uri);
    }
  } else {
    mimeType = normalizeAudioMimeType(input.mimeType, input.fileName);
    byteSize = await readFileSize(uri);
  }

  if (byteSize <= 0) {
    throw new ApiError('Could not read the selected media file.', 0, 'EMPTY_MEDIA');
  }

  const auth = await authorizeStatusSparkUpload(statusId, {
    kind,
    fileName,
    mimeType,
    byteSize,
    durationSeconds: kind === 'audio' ? input.durationSeconds : undefined,
  });
  onProgress?.(8);

  await uploadToSignedUrl(auth, { uri, name: fileName, mimeType }, onProgress);
  onProgress?.(92);

  const response = await apiRequest<
    DataResponse<{ spark: SparkItem; contributionCount: number }>
  >(`/statuses/${encodeURIComponent(statusId)}/sparks`, {
    method: 'POST',
    body: {
      uploadToken: auth.uploadToken,
      publicId: auth.publicId,
      secureUrl: auth.publicUrl,
      bytes: byteSize,
      mimeType,
      caption: input.caption?.trim() || undefined,
      ...(kind === 'audio'
        ? {
            durationSeconds: input.durationSeconds,
            waveform: input.waveform,
          }
        : {}),
    },
  });
  onProgress?.(100);
  return {
    spark: normalizeSparkItem(response.data.spark),
    contributionCount: Number(response.data.contributionCount ?? 0),
  };
}

export async function getStatusSparks(
  statusId: string,
  params?: { cursor?: string | null; limit?: number }
): Promise<SparkCursorPage<SparkItem>> {
  const response = await apiRequest<
    DataResponse<SparkCursorPage<SparkItem>>
  >(`/statuses/${encodeURIComponent(statusId)}/sparks`, {
    method: 'GET',
    query: {
      cursor: params?.cursor ? params.cursor : undefined,
      limit: params?.limit ?? 9,
    },
  });
  return {
    items: Array.isArray(response.data?.items)
      ? response.data.items.map(normalizeSparkItem)
      : [],
    nextCursor: response.data?.nextCursor ?? null,
    hasMore: Boolean(response.data?.hasMore),
  };
}

export async function getMyStatusSpark(
  statusId: string
): Promise<{ contributedByMe: boolean; contributionCount: number }> {
  const response = await apiRequest<
    DataResponse<{
      contributedByMe: boolean;
      contributionCount: number;
    }>
  >(`/statuses/${encodeURIComponent(statusId)}/sparks/me`, {
    method: 'GET',
  });
  return {
    contributedByMe: Boolean(response.data?.contributedByMe),
    contributionCount: Number(response.data?.contributionCount ?? 0),
  };
}

export async function shareSpark(
  sparkId: string,
  conversationIds: string[]
): Promise<{ sparkId: string; conversationIds: string[] }> {
  const response = await apiRequest<
    DataResponse<{ sparkId: string; conversationIds: string[] }>
  >(`/sparks/${encodeURIComponent(sparkId)}/share`, {
    method: 'POST',
    body: { conversationIds },
  });
  return response.data;
}

export async function deleteSpark(sparkId: string): Promise<void> {
  await apiRequest<{ success: boolean }>(
    `/sparks/${encodeURIComponent(sparkId)}`,
    { method: 'DELETE' }
  );
}