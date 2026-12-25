import { Image } from "expo-image";
import { useCallback, useRef, useState } from "react";
import {
  Modal,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from "react-native";

import { computeContainMediaBox } from "@/components/home/status-media-viewer-layout";
import { StatusVideoPlayer } from "@/components/shared/video/StatusVideoPlayer";
import { resolveStatusMediaUrl } from "@/services/api/statuses.api";
import type { StatusItem } from "@/types/chat";

type StatusMediaViewerProps = {
  visible: boolean;
  item: StatusItem;
  onClose: () => void;
};

const ZOOM_MAX = 3;
const ZOOM_MIN = 1;
const SWIPE_CLOSE_DY = 80;

function getTouchDistance(
  t1: { pageX: number; pageY: number },
  t2: { pageX: number; pageY: number },
) {
  return Math.hypot(t1.pageX - t2.pageX, t1.pageY - t2.pageY);
}

function getTouchMidpoint(
  t1: { pageX: number; pageY: number },
  t2: { pageX: number; pageY: number },
) {
  return {
    x: (t1.pageX + t2.pageX) / 2,
    y: (t1.pageY + t2.pageY) / 2,
  };
}

export function StatusMediaViewer({
  visible,
  item,
  onClose,
}: StatusMediaViewerProps) {
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [scale, setScale] = useState(ZOOM_MIN);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [videoAspectRatioEntry, setVideoAspectRatioEntry] = useState<{
    id: string;
    ratio: number;
  } | null>(null);

  const isPinchingRef = useRef(false);
  const singleTouchRef = useRef<{
    x: number;
    y: number;
    time: number;
  } | null>(null);
  const startRef = useRef<{
    scale: number;
    ox: number;
    oy: number;
    dist: number;
    mx: number;
    my: number;
  } | null>(null);

  const handleClose = useCallback(() => {
    setScale(ZOOM_MIN);
    setOffsetX(0);
    setOffsetY(0);
    setVideoAspectRatioEntry(null);
    isPinchingRef.current = false;
    singleTouchRef.current = null;
    startRef.current = null;
    onClose();
  }, [onClose]);

  const itemId = item?.id ?? null;
  const handleVideoAspectRatioResolved = useCallback(
    (ratio: number) => {
      if (itemId) {
        setVideoAspectRatioEntry({ id: itemId, ratio });
      }
    },
    [itemId],
  );

  const clampOffset = useCallback(
    (x: number, y: number, activeScale: number) => {
      if (activeScale <= ZOOM_MIN) return [0, 0] as const;
      const maxPanX = (screenWidth * (activeScale - 1)) / 2;
      const maxPanY = (screenHeight * (activeScale - 1)) / 2;
      return [
        Math.max(-maxPanX, Math.min(maxPanX, x)),
        Math.max(-maxPanY, Math.min(maxPanY, y)),
      ] as const;
    },
    [screenHeight, screenWidth],
  );

  const onTouchStart = useCallback(
    (e: GestureResponderEvent) => {
      const touches = e.nativeEvent.touches;
      if (touches.length === 2) {
        isPinchingRef.current = true;
        singleTouchRef.current = null;
        const [t1, t2] = touches;
        const mid = getTouchMidpoint(t1, t2);
        startRef.current = {
          scale,
          ox: offsetX,
          oy: offsetY,
          dist: getTouchDistance(t1, t2),
          mx: mid.x,
          my: mid.y,
        };
      } else if (touches.length === 1) {
        isPinchingRef.current = false;
        const [t] = touches;
        singleTouchRef.current =
          scale <= ZOOM_MIN
            ? { x: t.pageX, y: t.pageY, time: Date.now() }
            : null;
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
    [scale, offsetX, offsetY],
  );

  const onTouchMove = useCallback(
    (e: GestureResponderEvent) => {
      const touches = e.nativeEvent.touches;
      if (!startRef.current) return;

      if (isPinchingRef.current && touches.length === 2) {
        const [t1, t2] = touches;
        const dist = getTouchDistance(t1, t2);
        const nextScale = Math.max(
          ZOOM_MIN,
          Math.min(
            ZOOM_MAX,
            startRef.current.scale *
              (dist / Math.max(1, startRef.current.dist)),
          ),
        );
        setScale(nextScale);
        const mid = getTouchMidpoint(t1, t2);
        const [cx, cy] = clampOffset(
          startRef.current.ox + (mid.x - startRef.current.mx),
          startRef.current.oy + (mid.y - startRef.current.my),
          nextScale,
        );
        setOffsetX(cx);
        setOffsetY(cy);
      } else if (
        !isPinchingRef.current &&
        touches.length === 1 &&
        scale > ZOOM_MIN
      ) {
        const [t] = touches;
        const [cx, cy] = clampOffset(
          startRef.current.ox + (t.pageX - startRef.current.mx),
          startRef.current.oy + (t.pageY - startRef.current.my),
          scale,
        );
        setOffsetX(cx);
        setOffsetY(cy);
      }
    },
    [scale, clampOffset],
  );

  const onTouchEnd = useCallback(
    (e: GestureResponderEvent) => {
      if (e.nativeEvent.touches.length > 0) return;
      const wasPinching = isPinchingRef.current;
      const singleStart = singleTouchRef.current;
      isPinchingRef.current = false;
      singleTouchRef.current = null;
      startRef.current = null;

      if (scale <= ZOOM_MIN + 0.02) {
        setScale(ZOOM_MIN);
        setOffsetX(0);
        setOffsetY(0);

        if (!wasPinching && singleStart && e.nativeEvent.changedTouches[0]) {
          const endTouch = e.nativeEvent.changedTouches[0];
          const dx = endTouch.pageX - singleStart.x;
          const dy = endTouch.pageY - singleStart.y;
          const isTap =
            Math.abs(dx) < 8 &&
            Math.abs(dy) < 8 &&
            Date.now() - singleStart.time < 300;
          const isSwipeDown = dy > SWIPE_CLOSE_DY && Math.abs(dy) > Math.abs(dx);
          if (isTap || isSwipeDown) {
            handleClose();
          }
        }
      }
    },
    [scale, handleClose],
  );

  if (!visible || !item) return null;

  const isImage = item.type === "image" && Boolean(item.imageUrl);
  const isVideo = item.type === "video" && Boolean(item.videoUrl);
  const mediaUrl =
    (isImage ? item.imageUrl : isVideo ? item.videoUrl : null) ?? null;
  const resolvedUrl = mediaUrl ? resolveStatusMediaUrl(mediaUrl) : null;
  const activeVideoRatio =
    videoAspectRatioEntry?.id === item.id ? videoAspectRatioEntry.ratio : null;
  const videoStyle =
    computeContainMediaBox(screenWidth, screenHeight, activeVideoRatio) ??
    styles.mediaFill;

  return (
    <Modal
      visible
      animationType="fade"
      transparent
      onRequestClose={handleClose}
      hardwareAccelerated
    >
      <View style={styles.backdrop}>
        <View style={styles.mediaWrap}>
          {isImage && resolvedUrl ? (
            <View
              style={styles.imageWrap}
              onTouchStart={onTouchStart}
              onTouchMove={onTouchMove}
              onTouchEnd={onTouchEnd}
              onTouchCancel={onTouchEnd}
            >
              <Image
                source={{ uri: resolvedUrl }}
                style={[
                  styles.mediaFill,
                  {
                    transform: [
                      { scale },
                      { translateX: offsetX },
                      { translateY: offsetY },
                    ],
                  },
                ]}
                contentFit="contain"
                recyclingKey={item.id}
              />
            </View>
          ) : null}
          {isVideo && resolvedUrl ? (
            <StatusVideoPlayer
              uri={resolvedUrl}
              style={videoStyle}
              loop={false}
              muted={false}
              autoplay
              isActive
              contentFit="contain"
              onAspectRatioResolved={handleVideoAspectRatioResolved}
              onPress={handleClose}
            />
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: "#000000",
    flex: 1,
  },
  mediaWrap: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    overflow: "hidden",
  },
  imageWrap: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    width: "100%",
  },
  mediaFill: {
    height: "100%",
    width: "100%",
  },
});
