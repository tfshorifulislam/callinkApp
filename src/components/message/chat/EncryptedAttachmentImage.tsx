import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageStyle,
  type StyleProp,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { Colors, withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  ensureAttachmentLocalFile,
  getCachedAttachmentUriSync,
  invalidateCachedAttachment,
} from '@/services/chat/attachment-files';
import type { E2eeMediaDescriptor } from '@/services/e2ee/media-crypto';

type EncryptedAttachmentImageProps = {
  attachmentId: string;
  url: string;
  media: E2eeMediaDescriptor;
  preloadedLocalUri?: string | null;
  style?: StyleProp<ImageStyle>;
  contentFit?: 'cover' | 'contain' | 'fill';
  onCached?: (localUri: string) => void;
  onInvalidateCache?: () => void;
  onLongPress?: () => void;
};

type LoadState = {
  requestKey: string;
  uri: string | null;
  failed: boolean;
};

export function EncryptedAttachmentImage({
  attachmentId,
  url,
  media,
  preloadedLocalUri,
  style,
  contentFit = 'cover',
  onCached,
  onInvalidateCache,
  onLongPress,
}: EncryptedAttachmentImageProps) {
  const theme = useTheme();
  const [retryCount, setRetryCount] = useState(0);
  const [loadState, setLoadState] = useState<LoadState | null>(null);
  const onCachedRef = useRef(onCached);
  const onInvalidateCacheRef = useRef(onInvalidateCache);
  const failedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    onCachedRef.current = onCached;
    onInvalidateCacheRef.current = onInvalidateCache;
  }, [onCached, onInvalidateCache]);

  const safeFileName = media.fileName || 'image.jpg';
  const safeMimeType = media.mimeType || 'image/jpeg';
  const requestKey = `${attachmentId}:${url}:${media.sha256Base64}:${retryCount}`;
  const isRetry = retryCount > 0;
  const currentFailed =
    loadState?.requestKey === requestKey && loadState.failed;
  const canUseCached = !isRetry && !currentFailed;

  // Synchronous hit when the plaintext image is already cached or forwarded.
  const syncUri = canUseCached
    ? preloadedLocalUri ||
      getCachedAttachmentUriSync(attachmentId, safeFileName, true)
    : null;

  useEffect(() => {
    if (failedKeyRef.current === requestKey) {
      return;
    }
    let active = true;
    const forceRefresh = retryCount > 0;
    const targetUri = !forceRefresh
      ? preloadedLocalUri ||
        getCachedAttachmentUriSync(attachmentId, safeFileName, true)
      : null;

    if (targetUri) {
      void Promise.resolve().then(() => {
        if (!active) return;
        setLoadState({ requestKey, uri: targetUri, failed: false });
        onCachedRef.current?.(targetUri);
      });
      return () => {
        active = false;
      };
    }

    void ensureAttachmentLocalFile({
      attachment: {
        id: attachmentId,
        fileName: safeFileName,
        mimeType: safeMimeType,
        byteSize: media.byteSize || 0,
        url,
      },
      e2eeMedia: media,
      forceRefresh,
    })
      .then((result) => {
        if (!active) return;
        setLoadState({ requestKey, uri: result.fileUri, failed: false });
        onCachedRef.current?.(result.fileUri);
      })
      .catch(() => {
        if (!active) return;
        setLoadState({ requestKey, uri: null, failed: true });
      });

    return () => {
      active = false;
    };
  }, [
    attachmentId,
    media,
    preloadedLocalUri,
    requestKey,
    retryCount,
    safeFileName,
    safeMimeType,
    url,
  ]);

  const effectiveUri =
    syncUri ?? (loadState?.requestKey === requestKey ? loadState.uri : null);
  const hasFailed = !effectiveUri && currentFailed;

  if (hasFailed) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry decrypting image"
        onPress={() => setRetryCount((c) => c + 1)}
        onLongPress={onLongPress}
        style={[
          styles.placeholder,
          { backgroundColor: theme.backgroundElement },
          style,
        ]}>
        <Text style={[styles.errorLabel, { color: theme.textSecondary }]}>
          Unable to decrypt image
        </Text>
        <Text style={[styles.retryLabel, { color: Brand.colors.primaryRing }]}>
          Tap to retry
        </Text>
      </Pressable>
    );
  }

  if (!effectiveUri) {
    return (
      <View style={[styles.placeholder, style]}>
        <ActivityIndicator color={Brand.colors.primary} size="small" />
      </View>
    );
  }

  return (
    <Image
      source={{ uri: effectiveUri }}
      style={style}
      contentFit={contentFit}
      transition={0}
      onError={() => {
        failedKeyRef.current = requestKey;
        invalidateCachedAttachment(attachmentId, safeFileName, true);
        onInvalidateCacheRef.current?.();
        setLoadState({ requestKey, uri: null, failed: true });
      }}
    />
  );
}

const styles = StyleSheet.create({
  placeholder: {
    alignItems: 'center',
    backgroundColor: withAlpha(Colors.light.callBg, 0.16),
    borderRadius: 12,
    gap: 4,
    justifyContent: 'center',
    padding: 12,
  },
  errorLabel: {
    color: Colors.light.onMediaMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  retryLabel: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
