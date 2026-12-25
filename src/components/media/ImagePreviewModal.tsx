import {
  BackHandler,
  type GestureResponderEvent,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';

import { Colors, withAlpha } from '@/constants/theme';
import { EncryptedAttachmentImage } from '@/components/message/chat/EncryptedAttachmentImage';
import { ManagedRemoteImage } from '@/components/shared/ManagedRemoteImage';
import { resolveAttachmentUrl } from '@/services/api/messages.api';
import { resolveImagePreviewSourceMode } from '@/components/message/chat/attachment-helpers';
import type { Message } from '@/types/chat';
import { useScreenshotProtection } from '@/modules/screenshot-protection';

type ImagePreviewModalProps = {
  visible: boolean;
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  localUri?: string | null;
  authToken: string | null;
  onClose: () => void;
};

const MAX_SCALE = 3;
const MIN_SCALE = 1;

/**
 * Full-screen image viewer rendered inside the protected Activity window.
 *
 * - Renders inside the screen's Activity window (not an unshielded Dialog) so
 *   Android FLAG_SECURE remains enforced across the full-screen preview.
 * - Uses decrypted local bytes via EncryptedAttachmentImage / preloadedLocalUri
 *   with explicit viewport sizing and `contentFit="contain"`.
 * - Pinch to zoom and drag pan; no Download or Share actions exposed.
 */
export function ImagePreviewModal({
  visible,
  attachment,
  e2eeMedia,
  localUri,
  authToken,
  onClose,
}: ImagePreviewModalProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  useScreenshotProtection(visible);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [onClose, visible]);

  const [scale, setScale] = useState(MIN_SCALE);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);

  const startRef = useRef<{
    scale: number;
    ox: number;
    oy: number;
    dist: number;
    mx: number;
    my: number;
  } | null>(null);
  const isPinchingRef = useRef(false);

  const clampOffset = useCallback(
    (x: number, y: number, activeScale: number) => {
      if (activeScale <= MIN_SCALE) return [0, 0] as const;
      const maxPanX = (screenWidth * (activeScale - 1)) / 2;
      const maxPanY = (screenHeight * (activeScale - 1)) / 2;
      return [
        Math.max(-maxPanX, Math.min(maxPanX, x)),
        Math.max(-maxPanY, Math.min(maxPanY, y)),
      ] as const;
    },
    [screenHeight, screenWidth]
  );

  const getDistance = (
    t1: { pageX: number; pageY: number },
    t2: { pageX: number; pageY: number }
  ) => Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY);

  const getMid = (
    t1: { pageX: number; pageY: number },
    t2: { pageX: number; pageY: number }
  ) => ({
    x: (t1.pageX + t2.pageX) / 2,
    y: (t1.pageY + t2.pageY) / 2,
  });

  const onTouchStart = useCallback(
    (e: GestureResponderEvent) => {
      const touches = e.nativeEvent.touches;
      if (touches.length === 2) {
        isPinchingRef.current = true;
        const [t1, t2] = touches;
        const mid = getMid(t1, t2);
        startRef.current = {
          scale,
          ox: offsetX,
          oy: offsetY,
          dist: getDistance(t1, t2),
          mx: mid.x,
          my: mid.y,
        };
      } else if (touches.length === 1) {
        isPinchingRef.current = false;
        const [t] = touches;
        startRef.current = {
          scale,
          ox: offsetX,
          oy: offsetY,
          dist: 0,
          mx: t.pageX,
          my: t.pageY,
        };
      }
    },
    [scale, offsetX, offsetY]
  );

  const onTouchMove = useCallback(
    (e: GestureResponderEvent) => {
      const touches = e.nativeEvent.touches;
      if (!startRef.current) return;

      if (isPinchingRef.current && touches.length === 2) {
        const [t1, t2] = touches;
        const dist = getDistance(t1, t2);
        const newScale = Math.max(
          MIN_SCALE,
          Math.min(
            MAX_SCALE,
            startRef.current.scale * (dist / Math.max(1, startRef.current.dist))
          )
        );
        setScale(newScale);
        const mid = getMid(t1, t2);
        const [cx, cy] = clampOffset(
          startRef.current.ox + (mid.x - startRef.current.mx),
          startRef.current.oy + (mid.y - startRef.current.my),
          newScale
        );
        setOffsetX(cx);
        setOffsetY(cy);
      } else if (!isPinchingRef.current && touches.length === 1 && scale > MIN_SCALE) {
        const [t] = touches;
        const [cx, cy] = clampOffset(
          startRef.current.ox + (t.pageX - startRef.current.mx),
          startRef.current.oy + (t.pageY - startRef.current.my),
          scale
        );
        setOffsetX(cx);
        setOffsetY(cy);
      }
    },
    [scale, clampOffset]
  );

  const onTouchEnd = useCallback(() => {
    isPinchingRef.current = false;
    if (scale <= MIN_SCALE + 0.02) {
      setScale(MIN_SCALE);
      setOffsetX(0);
      setOffsetY(0);
    }
    startRef.current = null;
  }, [scale]);

  if (!visible) return null;

  const attachmentUrl = resolveAttachmentUrl(attachment.url);
  const sourceMode = resolveImagePreviewSourceMode({
    rawUrl: attachment.url,
    resolvedUrl: attachmentUrl,
    hasE2eeMedia: Boolean(e2eeMedia),
    preloadedLocalUri: localUri,
  });
  const imageDimensions = {
    width: Math.max(200, screenWidth),
    height: Math.max(200, screenHeight),
  };

  return (
    <View style={styles.root}>
      <View style={styles.backdrop} pointerEvents="none" />

      <View
        style={styles.container}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        <View
          style={[
            styles.imageWrapper,
            imageDimensions,
            {
              transform: [{ scale }, { translateX: offsetX }, { translateY: offsetY }],
            },
          ]}
        >
          {sourceMode === 'local' ? (
            <Image
              source={{ uri: attachment.url }}
              style={imageDimensions}
              contentFit="contain"
            />
          ) : sourceMode === 'e2ee' && e2eeMedia ? (
            <EncryptedAttachmentImage
              attachmentId={attachment.id}
              url={attachmentUrl ?? ''}
              media={e2eeMedia}
              preloadedLocalUri={localUri}
              style={imageDimensions}
              contentFit="contain"
            />
          ) : sourceMode === 'cached' && localUri ? (
            <Image
              source={{ uri: localUri }}
              style={imageDimensions}
              contentFit="contain"
            />
          ) : sourceMode === 'remote' && attachmentUrl ? (
            <ManagedRemoteImage
              cacheKey={`chat-preview:${attachment.id}`}
              url={attachmentUrl}
              scope="chat"
              headers={authToken ? { Authorization: `Bearer ${authToken}` } : undefined}
              style={imageDimensions}
              contentFit="contain"
            />
          ) : null}
        </View>
      </View>

      <View
        style={[
          styles.topBar,
          { paddingTop: Math.max(insets.top, 12) + 4 },
        ]}
        pointerEvents="box-none"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close image preview"
          hitSlop={10}
          onPress={onClose}
          style={styles.closeBtn}
        >
          <X size={24} color={Colors.light.onMedia} strokeWidth={2.5} />
        </Pressable>
      </View>

      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        style={[
          styles.fileName,
          { bottom: Math.max(insets.bottom, 14) + 8 },
        ]}
      >
        {e2eeMedia?.fileName || attachment.fileName || 'Image'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 1000,
    elevation: 32,
    backgroundColor: Colors.light.mediaBackground,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: Colors.light.backdropHeavy,
  },
  container: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageWrapper: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    right: 0,
    left: 0,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: 16,
  },
  closeBtn: {
    backgroundColor: Colors.light.backdrop,
    borderRadius: 22,
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fileName: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: withAlpha(Colors.light.mediaBackground, 0.6),
    color: Colors.light.onMedia,
    fontSize: 13,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    maxWidth: '82%',
    textAlign: 'center',
    pointerEvents: 'none',
  },
});
