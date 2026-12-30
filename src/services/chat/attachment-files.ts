import { gcm } from '@noble/ciphers/aes.js';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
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
import { ensureCryptoRandomValues } from '@/services/e2ee/crypto-polyfill';
import { arrayBufferToBase64, base64ToArrayBuffer } from '@/services/e2ee/encoding';
import { decryptMediaBytes } from '@/services/e2ee/media-crypto';
import type { Message } from '@/types/chat';

const LOCAL_CACHE_KEY_STORE = 'callink.e2ee.local_cache_key';
let cachedLocalAesKey: Uint8Array | null = null;

async function getOrCreateLocalCacheKey(): Promise<Uint8Array> {
  if (cachedLocalAesKey) return cachedLocalAesKey;
  if (Platform.OS === 'web') {
    throw new Error('Local encrypted cache is unavailable on web.');
  }
  const existing = await SecureStore.getItemAsync(LOCAL_CACHE_KEY_STORE);
  if (existing) {
    cachedLocalAesKey = new Uint8Array(base64ToArrayBuffer(existing));
    return cachedLocalAesKey;
  }
  ensureCryptoRandomValues();
  const key = globalThis.crypto.getRandomValues(new Uint8Array(32));
  await SecureStore.setItemAsync(
    LOCAL_CACHE_KEY_STORE,
    arrayBufferToBase64(key.buffer as ArrayBuffer),
    { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
  );
  cachedLocalAesKey = key;
  return key;
}

async function writeEncryptedAtRestCopy(
  attachmentId: string,
  plainBytes: Uint8Array
): Promise<void> {
  if (Platform.OS === 'web' || !attachmentId || plainBytes.byteLength <= 0) {
    return;
  }
  try {
    const key = await getOrCreateLocalCacheKey();
    ensureCryptoRandomValues();
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const cipher = gcm(key, iv).encrypt(plainBytes);
    const out = new Uint8Array(12 + cipher.byteLength);
    out.set(iv, 0);
    out.set(cipher, 12);
    const encFile = new File(Paths.cache, `enc_att_${attachmentId}.bin`);
    await encFile.write(out);
  } catch {
    // Non-fatal encrypted-at-rest mirror error
  }
}

async function readEncryptedAtRestCopy(
  attachmentId: string
): Promise<Uint8Array | null> {
  if (Platform.OS === 'web' || !attachmentId) return null;
  try {
    const encFile = new File(Paths.cache, `enc_att_${attachmentId}.bin`);
    if (!isNonEmptyFile(encFile)) return null;
    const raw = await encFile.bytes();
    if (raw.byteLength <= 12) return null;
    const key = await getOrCreateLocalCacheKey();
    const iv = raw.subarray(0, 12);
    const cipher = raw.subarray(12);
    return gcm(key, iv).decrypt(cipher);
  } catch {
    return null;
  }
}

/**
 * Purges plaintext `dec_*` and temp `dl_enc_*` files from `Paths.cache` on app
 * startup/restart (e.g. after a crash), while preserving encrypted-at-rest
 * `enc_att_*` mirrors for the active account.
 */
export function clearStaleDecryptedTempFiles(): void {
  if (Platform.OS === 'web') return;
  try {
    const cacheDir = new Directory(Paths.cache);
    if (!cacheDir.exists) return;
    for (const entry of cacheDir.list()) {
      if (
        entry instanceof File &&
        (entry.name.startsWith('dec_') || entry.name.startsWith('dl_enc_'))
      ) {
        deleteFileQuietly(entry);
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Deletes all decrypted (`dec_*`), temporary encrypted download (`dl_enc_*`),
 * and encrypted-at-rest (`enc_att_*`) attachment files from `Paths.cache`.
 * Called on logout and account switching.
 */
export function clearDecryptedAttachmentCache(): void {
  activeDownloadsByAttachmentId.clear();
  cachedLocalAesKey = null;
  if (Platform.OS === 'web') return;
  try {
    const cacheDir = new Directory(Paths.cache);
    if (!cacheDir.exists) return;
    for (const entry of cacheDir.list()) {
      if (
        entry instanceof File &&
        (entry.name.startsWith('dec_') ||
          entry.name.startsWith('dl_enc_') ||
          entry.name.startsWith('enc_att_'))
      ) {
        deleteFileQuietly(entry);
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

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

function isNonEmptyFile(file: File): boolean {
  try {
    return file.exists && (file.size ?? 0) > 0;
  } catch {
    return false;
  }
}

function deleteFileQuietly(file: File): void {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Synchronously checks whether a non-optimistic chat attachment already
 * exists as a non-empty file in the local app cache directory.
 */
export function getCachedAttachmentUriSync(
  attachmentId: string,
  fileName: string,
  isE2ee: boolean
): string | null {
  if (Platform.OS === 'web' || !attachmentId) return null;
  try {
    const file = getCachedAttachmentDestination(attachmentId, fileName, isE2ee);
    if (isNonEmptyFile(file)) {
      return file.uri;
    }
    deleteFileQuietly(file);
    return null;
  } catch {
    return null;
  }
}

/**
 * Persists already-available plaintext attachment bytes (e.g. just encrypted
 * and sent by the current user) into the decrypted local cache so the sender
 * can render and preview it immediately without re-downloading ciphertext.
 */
export function seedDecryptedAttachmentCache(input: {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  remoteUrl?: string | null;
  plainBytes: Uint8Array;
}): string | null {
  if (
    Platform.OS === 'web' ||
    !input.attachmentId ||
    input.plainBytes.byteLength <= 0
  ) {
    return null;
  }
  try {
    const destination = getCachedAttachmentDestination(
      input.attachmentId,
      input.fileName || 'attachment',
      true
    );
    if (!isNonEmptyFile(destination)) {
      deleteFileQuietly(destination);
      destination.writeSync(input.plainBytes);
    }
    if (!isNonEmptyFile(destination)) {
      deleteFileQuietly(destination);
      return null;
    }
    void writeEncryptedAtRestCopy(input.attachmentId, input.plainBytes);
    void registerCachedMediaFile({
      key: `chat-attachment:${input.attachmentId}`,
      localUri: destination.uri,
      kind: getMediaKindFromMime(input.mimeType || 'application/octet-stream'),
      scope: 'chat',
      url: input.remoteUrl ?? null,
    });
    return destination.uri;
  } catch {
    return null;
  }
}

/**
 * Removes any locally cached plaintext/downloaded copy of an attachment so a
 * retry will fetch and verify/decrypt fresh bytes from the server.
 */
export function invalidateCachedAttachment(
  attachmentId: string,
  fileName: string,
  isE2ee: boolean
): void {
  if (Platform.OS === 'web' || !attachmentId) return;
  try {
    deleteFileQuietly(
      getCachedAttachmentDestination(attachmentId, fileName, isE2ee)
    );
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Downloads (and decrypts + integrity-verifies when `e2eeMedia` is present)
 * an attachment into the local cache, reporting incremental progress updates.
 */
export async function ensureAttachmentLocalFile(input: {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  forceRefresh?: boolean;
  onProgress?: (percent: number) => void;
}): Promise<AttachmentDownloadResult> {
  const { attachment, e2eeMedia, forceRefresh = false, onProgress } = input;
  const existing = activeDownloadsByAttachmentId.get(attachment.id);
  if (existing && !forceRefresh) {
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

  let entry: ActiveDownloadEntry;
  const promise = runAttachmentDownload({
    attachment,
    e2eeMedia,
    forceRefresh,
    onProgress: emitProgress,
  }).finally(() => {
    if (activeDownloadsByAttachmentId.get(attachment.id) === entry) {
      activeDownloadsByAttachmentId.delete(attachment.id);
    }
  });

  entry = { promise, listeners };
  activeDownloadsByAttachmentId.set(attachment.id, entry);
  return promise;
}

async function runAttachmentDownload(input: {
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  forceRefresh?: boolean;
  onProgress?: (percent: number) => void;
}): Promise<AttachmentDownloadResult> {
  const { attachment, e2eeMedia, forceRefresh = false, onProgress } = input;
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

const MAX_IN_MEMORY_E2EE_BYTES = 25 * 1024 * 1024;

  if (e2eeMedia) {
    const expectedBytes = e2eeMedia.byteSize || attachment.byteSize || 0;
    if (expectedBytes > MAX_IN_MEMORY_E2EE_BYTES) {
      throw new Error('Encrypted attachment exceeds the 25 MB mobile memory limit.');
    }
    const destination = getCachedAttachmentDestination(
      attachment.id,
      targetName,
      true
    );
    if (!forceRefresh && isNonEmptyFile(destination)) {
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
    if (!forceRefresh) {
      const restoredPlain = await readEncryptedAtRestCopy(attachment.id);
      if (restoredPlain && restoredPlain.byteLength > 0) {
        await destination.write(restoredPlain);
        if (isNonEmptyFile(destination)) {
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
      }
    }
    deleteFileQuietly(destination);

    onProgress?.(4);
    let cipherBytes: Uint8Array;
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
        cipherBytes = await downloadedCipher.bytes();
      } finally {
        deleteFileQuietly(tempCipherFile);
      }
    } else {
      const response = await fetch(url, { headers });
      if (!response.ok) {
        throw new Error(`Failed to fetch encrypted attachment (${response.status})`);
      }
      onProgress?.(86);
      cipherBytes = new Uint8Array(await response.arrayBuffer());
    }

    if (cipherBytes.byteLength <= 0) {
      throw new Error('Encrypted attachment download returned empty data.');
    }
    if (cipherBytes.byteLength > MAX_IN_MEMORY_E2EE_BYTES) {
      throw new Error('Encrypted attachment exceeds the 25 MB mobile memory limit.');
    }

    onProgress?.(94);
    const plainBytes = await decryptMediaBytes(
      cipherBytes,
      e2eeMedia.keyBase64,
      e2eeMedia.ivBase64,
      e2eeMedia.sha256Base64
    );
    try {
      // Expo SDK 58 File.write() is async: await completion before verifying
      // size on disk so the decrypted cache file is not deleted prematurely.
      await destination.write(plainBytes);
    } catch (writeErr) {
      deleteFileQuietly(destination);
      throw writeErr;
    }
    if (!isNonEmptyFile(destination)) {
      deleteFileQuietly(destination);
      throw new Error('Failed to write decrypted attachment to cache.');
    }
    void writeEncryptedAtRestCopy(attachment.id, plainBytes);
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
  if (!forceRefresh && isNonEmptyFile(destination)) {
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
  deleteFileQuietly(destination);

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
