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
import { useTheme } from '@/hooks/use-theme';
import {
  ensureAttachmentLocalFile,
  getCachedAttachmentUriSync,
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
  onLongPress,
}: EncryptedAttachmentImageProps) {
  const theme = useTheme();
  const [retryCount, setRetryCount] = useState(0);
  const [loadState, setLoadState] = useState<LoadState | null>(null);
  const onCachedRef = useRef(onCached);

  useEffect(() => {
    onCachedRef.current = onCached;
  }, [onCached]);

  const safeFileName = media.fileName || 'image.jpg';
  const safeMimeType = media.mimeType || 'image/jpeg';
  const requestKey = `${attachmentId}:${url}:${media.sha256Base64}:${retryCount}`;

  // Synchronous hit when the plaintext image is already cached or forwarded.
  const syncUri =
    preloadedLocalUri ||
    getCachedAttachmentUriSync(attachmentId, safeFileName, true);

  useEffect(() => {
    let active = true;
    const targetUri =
      preloadedLocalUri ||
      getCachedAttachmentUriSync(attachmentId, safeFileName, true);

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
    safeFileName,
    safeMimeType,
    url,
  ]);

  const effectiveUri =
    syncUri ?? (loadState?.requestKey === requestKey ? loadState.uri : null);
  const hasFailed =
    !effectiveUri && loadState?.requestKey === requestKey && loadState.failed;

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
    />
  );
}

const styles = StyleSheet.create({
  placeholder: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.16)',
    borderRadius: 12,
    gap: 4,
    justifyContent: 'center',
    padding: 12,
  },
  errorLabel: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  retryLabel: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});
