import { GestureResponderEvent, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Image } from 'expo-image';
import { useCallback, useRef, useState } from 'react';
import { X } from 'lucide-react-native';

import { EncryptedAttachmentImage } from '@/components/message/chat/EncryptedAttachmentImage';
import { ManagedRemoteImage } from '@/components/shared/ManagedRemoteImage';
import { resolveAttachmentUrl } from '@/services/api/messages.api';
import { isLocalAttachmentUri } from '@/components/message/chat/attachment-helpers';
import type { Message } from '@/types/chat';
import { useScreenshotProtection } from '@/modules/screenshot-protection';

type ImagePreviewModalProps = {
  visible: boolean;
  attachment: NonNullable<Message['attachment']>;
  e2eeMedia?: Message['e2eeMedia'];
  authToken: string | null;
  onClose: () => void;
};

const MAX_SCALE = 3;
const MIN_SCALE = 1;

/**
 * Full-screen image viewer for image attachments.
 *
 * - Shows the image (local, remote, or E2EE-decrypted) preserving aspect ratio
 *   with `contentFit="contain"`.
 * - Pinch to zoom (two fingers) and pan (one finger when zoomed).
 * - Explicit Close button.
 * - Enables Android FLAG_SECURE while open via useScreenshotProtection and
 *   releases it on close/unmount.
 */
export function ImagePreviewModal({
  visible,
  attachment,
  e2eeMedia,
  authToken,
  onClose,
}: ImagePreviewModalProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  // Native Android FLAG_SECURE while the preview is visible; released on
  // close/unmount via the existing tag-counted screenshot-protection hook.
  useScreenshotProtection(visible);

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
    (x: number, y: number) => {
      const limit = Math.max(screenWidth, screenHeight) * scale;
      return [
        Math.max(-limit, Math.min(limit, x)),
        Math.max(-limit, Math.min(limit, y)),
      ];
    },
    [scale, screenWidth, screenHeight]
  );

  const getDistance = (t1: { pageX: number; pageY: number }, t2: { pageX: number; pageY: number }) =>
    Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY);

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
          Math.min(MAX_SCALE, startRef.current.scale * (dist / Math.max(1, startRef.current.dist)))
        );
        if (newScale !== scale) setScale(newScale);
        const mid = getMid(t1, t2);
        const [cx, cy] = clampOffset(
          startRef.current.ox + (mid.x - startRef.current.mx),
          startRef.current.oy + (mid.y - startRef.current.my)
        );
        setOffsetX(cx);
        setOffsetY(cy);
        startRef.current.mx = mid.x;
        startRef.current.my = mid.y;
      } else if (!isPinchingRef.current && touches.length === 1) {
        const [t] = touches;
        const [cx, cy] = clampOffset(
          startRef.current.ox + (t.pageX - startRef.current.mx),
          startRef.current.oy + (t.pageY - startRef.current.my)
        );
        setOffsetX(cx);
        setOffsetY(cy);
        startRef.current.mx = t.pageX;
        startRef.current.my = t.pageY;
      }
    },
    [scale, clampOffset]
  );

  const onTouchEnd = useCallback(() => {
    isPinchingRef.current = false;
    if (scale === MIN_SCALE) {
      setOffsetX(0);
      setOffsetY(0);
    }
    startRef.current = null;
  }, [scale]);

  const attachmentUrl = resolveAttachmentUrl(attachment.url);
  const isLocal = isLocalAttachmentUri(attachment.url);
  const isE2ee = Boolean(e2eeMedia);

  return (
    <View style={styles.root}>
      <View
        style={styles.backdrop}
        pointerEvents="box-none"
      />
      <View style={styles.container} pointerEvents="box-none">
        <View
          style={[
            styles.imageWrapper,
            {
              transform: [{ scale }, { translateX: offsetX }, { translateY: offsetY }],
            },
          ]}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
        >
          {isE2ee && attachmentUrl ? (
            <EncryptedAttachmentImage
              attachmentId={attachment.id}
              url={attachmentUrl}
              media={e2eeMedia!}
              style={styles.image}
              contentFit="contain"
            />
          ) : isLocal ? (
            <Image source={{ uri: attachment.url }} style={styles.image} contentFit="contain" />
          ) : attachmentUrl ? (
            <ManagedRemoteImage
              cacheKey={`chat-preview:${attachment.id}`}
              url={attachmentUrl}
              scope="chat"
              headers={authToken ? { Authorization: `Bearer ${authToken}` } : undefined}
              style={styles.image}
              contentFit="contain"
            />
          ) : null}
        </View>
      </View>

      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="Close image preview"
          hitSlop={10}
          onPress={onClose}
          style={styles.closeBtn}>
          <X size={24} color="#FFFFFF" strokeWidth={2.5} />
        </Pressable>
      </View>

      <Text style={styles.fileName}>
        {e2eeMedia?.fileName || attachment.fileName || 'Image'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.92)',
  },
  container: {
    ...StyleSheet.absoluteFill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageWrapper: {
    // Size is intrinsic to the image; transform scales around its center.
  },
  image: {
    resizeMode: 'contain',
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    gap: 12,
    pointerEvents: 'box-none',
  },
  closeBtn: {
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 26,
    width: 52,
    height: 52,
    justifyContent: 'center',
    alignItems: 'center',
    pointerEvents: 'box-none',
  },
  fileName: {
    position: 'absolute',
    bottom: 22,
    alignSelf: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    color: '#FFFFFF',
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    maxWidth: '80%',
    textAlign: 'center',
    pointerEvents: 'none',
  },
});
