import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import {
  isLocalAttachmentUri,
  sanitizeAttachmentFileName,
} from '@/components/message/chat/attachment-helpers';
import { getApiAccessToken } from '@/services/api/client';
import { resolveAttachmentUrl } from '@/services/api/messages.api';
import {
  registerCachedMediaFile,
  type CacheMediaKind,
} from '@/services/cache/offline-cache';
import { decryptMediaBytes } from '@/services/e2ee/media-crypto';
import type { Message } from '@/types/chat';

export type AttachmentDownloadResult = {
  fileUri: string;
  targetName: string;
  targetMime: string;
};

type ActiveDownloadEntry = {
  promise: Promise<AttachmentDownloadResult>;
  listeners: Set<(percent: number) => void>;
};

const activeDownloadsByAttachmentId = new Map<string, ActiveDownloadEntry>();

function getMediaKindFromMime(mimeType: string): CacheMediaKind {
  const lower = mimeType.toLowerCase();
  if (lower.startsWith('image/')) return 'image';
  if (lower.startsWith('video/')) return 'video';
  if (lower.startsWith('audio/')) return 'audio';
  return 'file';
}

export function getCachedAttachmentDestination(
  attachmentId: string,
  fileName: string,
  isE2ee: boolean
): File {
  const safeName = sanitizeAttachmentFileName(fileName);
  const name = isE2ee
    ? `dec_${attachmentId}_${safeName}`
    : `${attachmentId}_${safeName}`;
  return new File(Paths.cache, name);
}

/**
 * Synchronously checks whether a non-optimistic chat attachment already
 * exists in the local app cache directory. Returns null on web or on error.
 */
export function getCachedAttachmentUriSync(
  attachmentId: string,
  fileName: string,
  isE2ee: boolean
): string | null {
  if (Platform.OS === 'web' || !attachmentId) return null;
  try {
    const file = getCachedAttachmentDestination(attachmentId, fileName, isE2ee);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/**
 * Downloads (and decrypts + integrity-verifies when `e2eeMedia` is present)
 * an attachment into the local cache, reporting incremental progress updates.
 */
export async function ensureAttachmentLocalFile(input: {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  onProgress?: (percent: number) => void;
}): Promise<AttachmentDownloadResult> {
  const { attachment, e2eeMedia, onProgress } = input;
  const existing = activeDownloadsByAttachmentId.get(attachment.id);
  if (existing) {
    if (onProgress) {
      existing.listeners.add(onProgress);
    }
    return existing.promise.finally(() => {
      if (onProgress) {
        existing.listeners.delete(onProgress);
      }
    });
  }

  const listeners = new Set<(percent: number) => void>();
  if (onProgress) {
    listeners.add(onProgress);
  }
  const emitProgress = (percent: number) => {
    for (const listener of listeners) {
      listener(percent);
    }
  };

  const promise = runAttachmentDownload({
    attachment,
    e2eeMedia,
    onProgress: emitProgress,
  }).finally(() => {
    activeDownloadsByAttachmentId.delete(attachment.id);
  });

  activeDownloadsByAttachmentId.set(attachment.id, { promise, listeners });
  return promise;
}

async function runAttachmentDownload(input: {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  onProgress?: (percent: number) => void;
}): Promise<AttachmentDownloadResult> {
  const { attachment, e2eeMedia, onProgress } = input;
  const targetName = e2eeMedia?.fileName || attachment.fileName || 'attachment';
  const targetMime =
    e2eeMedia?.mimeType || attachment.mimeType || 'application/octet-stream';

  if (isLocalAttachmentUri(attachment.url)) {
    onProgress?.(100);
    return {
      fileUri: attachment.url,
      targetName,
      targetMime,
    };
  }

  const url = resolveAttachmentUrl(attachment.url);
  if (!url) {
    throw new Error('Attachment URL unavailable.');
  }

  const token = getApiAccessToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  const mediaKind = getMediaKindFromMime(targetMime);
  const cacheKey = `chat-attachment:${attachment.id}`;

  if (e2eeMedia) {
    const destination = getCachedAttachmentDestination(
      attachment.id,
      targetName,
      true
    );
    if (destination.exists) {
      void registerCachedMediaFile({
        key: cacheKey,
        localUri: destination.uri,
        kind: mediaKind,
        scope: 'chat',
        url,
      });
      onProgress?.(100);
      return { fileUri: destination.uri, targetName, targetMime };
    }

    onProgress?.(4);
    let cipherBuffer: ArrayBuffer;
    if (Platform.OS !== 'web') {
      const tempCipherFile = new File(
        Paths.cache,
        `dl_enc_${attachment.id}_${Date.now()}.bin`
      );
      try {
        const downloadedCipher = await File.downloadFileAsync(
          url,
          tempCipherFile,
          {
            headers,
            idempotent: true,
            onProgress: ({ bytesWritten, totalBytes }) => {
              const denom = totalBytes > 0 ? totalBytes : attachment.byteSize || 0;
              if (denom > 0) {
                const pct = Math.min(86, Math.max(4, Math.round((bytesWritten / denom) * 86)));
                onProgress?.(pct);
              }
            },
          }
        );
        onProgress?.(90);
        cipherBuffer = await downloadedCipher.arrayBuffer();
      } finally {
        try {
          if (tempCipherFile.exists) {
            tempCipherFile.delete();
          }
        } catch {
          // Ignore temp file cleanup failure
        }
      }
    } else {
      const response = await fetch(url, { headers });
      if (!response.ok) {
        throw new Error(`Failed to fetch encrypted attachment (${response.status})`);
      }
      onProgress?.(86);
      cipherBuffer = await response.arrayBuffer();
    }

    onProgress?.(94);
    const plainBytes = await decryptMediaBytes(
      new Uint8Array(cipherBuffer),
      e2eeMedia.keyBase64,
      e2eeMedia.ivBase64,
      e2eeMedia.sha256Base64
    );
    destination.write(plainBytes);
    void registerCachedMediaFile({
      key: cacheKey,
      localUri: destination.uri,
      kind: mediaKind,
      scope: 'chat',
      url,
    });
    onProgress?.(100);
    return { fileUri: destination.uri, targetName, targetMime };
  }

  const destination = getCachedAttachmentDestination(
    attachment.id,
    targetName,
    false
  );
  if (destination.exists) {
    void registerCachedMediaFile({
      key: cacheKey,
      localUri: destination.uri,
      kind: mediaKind,
      scope: 'chat',
      url,
    });
    onProgress?.(100);
    return { fileUri: destination.uri, targetName, targetMime };
  }

  onProgress?.(4);
  const downloaded = await File.downloadFileAsync(url, destination, {
    headers,
    idempotent: true,
    onProgress: ({ bytesWritten, totalBytes }) => {
      const denom = totalBytes > 0 ? totalBytes : attachment.byteSize || 0;
      if (denom > 0) {
        const pct = Math.min(98, Math.max(4, Math.round((bytesWritten / denom) * 98)));
        onProgress?.(pct);
      }
    },
  });
  void registerCachedMediaFile({
    key: cacheKey,
    localUri: downloaded.uri,
    kind: mediaKind,
    scope: 'chat',
    url,
  });
  onProgress?.(100);
  return { fileUri: downloaded.uri, targetName, targetMime };
}
