import { File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ImageStyle,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { getApiAccessToken } from '@/services/api/client';
import {
  registerCachedMediaFile,
  touchCachedMedia,
} from '@/services/cache/offline-cache';
import { decryptMediaBytes, type E2eeMediaDescriptor } from '@/services/e2ee/media-crypto';

type EncryptedAttachmentImageProps = {
  attachmentId: string;
  url: string;
  media: E2eeMediaDescriptor;
  style?: StyleProp<ImageStyle>;
  contentFit?: 'cover' | 'contain' | 'fill';
  onCached?: (localUri: string) => void;
};

export function EncryptedAttachmentImage({
  attachmentId,
  url,
  media,
  style,
  contentFit = 'cover',
  onCached,
}: EncryptedAttachmentImageProps) {
  const theme = useTheme();
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const onCachedRef = useRef(onCached);

  useEffect(() => {
    onCachedRef.current = onCached;
  }, [onCached]);

  useEffect(() => {
    let active = true;

    const loadDecrypted = async () => {
      const safeName = media.fileName.replace(/[^A-Za-z0-9._-]/g, '_');
      const cached = new File(Paths.cache, `dec_${attachmentId}_${safeName}`);
      const cacheKey = `chat-attachment:${attachmentId}`;
      if (cached.exists) {
        void touchCachedMedia(cacheKey);
        void registerCachedMediaFile({
          key: cacheKey,
          localUri: cached.uri,
          kind: 'image',
          scope: 'chat',
          url,
        });
        if (active) {
          setLocalUri(cached.uri);
          onCachedRef.current?.(cached.uri);
        }
        return;
      }

      const token = getApiAccessToken();
      const response = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) {
        throw new Error(`Failed to fetch encrypted image (${response.status})`);
      }

      const cipherBuffer = await response.arrayBuffer();
      const plainBytes = await decryptMediaBytes(
        new Uint8Array(cipherBuffer),
        media.keyBase64,
        media.ivBase64,
        media.sha256Base64
      );
      cached.write(plainBytes);
      void registerCachedMediaFile({
        key: cacheKey,
        localUri: cached.uri,
        kind: 'image',
        scope: 'chat',
        url,
      });
      if (active) {
        setLocalUri(cached.uri);
        onCachedRef.current?.(cached.uri);
      }
    };

    void loadDecrypted().catch(() => {
      if (active) setFailed(true);
    });

    return () => {
      active = false;
    };
  }, [attachmentId, media.fileName, media.ivBase64, media.keyBase64, media.sha256Base64, url]);

  if (failed) {
    return (
      <View
        style={[
          styles.placeholder,
          { backgroundColor: theme.backgroundElement },
          style,
        ]}>
        <Text style={[styles.errorLabel, { color: theme.textSecondary }]}>
          Unable to decrypt image
        </Text>
      </View>
    );
  }

  if (!localUri) {
    return (
      <View style={[styles.placeholder, style]}>
        <ActivityIndicator color={Brand.colors.primary} size="small" />
      </View>
    );
  }

  return <Image source={{ uri: localUri }} style={style} contentFit={contentFit} />;
}

const styles = StyleSheet.create({
  placeholder: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.16)',
    borderRadius: 12,
    justifyContent: 'center',
    padding: 12,
  },
  errorLabel: {
    color: '#CBD5E1',
    fontSize: 11,
    fontWeight: '600',
  },
});
