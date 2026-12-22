import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useState } from "react";
import {
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useSafeAreaInsets } from "react-native-safe-area-context";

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
const ZOOM_STEP = 0.5;

export function StatusMediaViewer({
  visible,
  item,
  onClose,
}: StatusMediaViewerProps) {
  if (!visible) return null;
  const insets = useSafeAreaInsets();

  const isImage = item.type === "image" && Boolean(item.imageUrl);
  const isVideo = item.type === "video" && Boolean(item.videoUrl);
  const mediaUrl =
    (isImage ? item.imageUrl : isVideo ? item.videoUrl : null) ?? null;
  const resolvedUrl = mediaUrl ? resolveStatusMediaUrl(mediaUrl) : null;

  // --- Image zoom/pan state -----------------------------------------------
  const [scale, setScale] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);

  const clampOffset = () => {
    if (scale <= ZOOM_MIN) {
      setOffsetX(0);
      setOffsetY(0);
      return;
    }
    const overshoot = (scale - 1) * 150;
    setOffsetX((prev) => Math.max(-overshoot, Math.min(overshoot, prev)));
    setOffsetY((prev) => Math.max(-overshoot, Math.min(overshoot, prev)));
  };

  const zoomIn = () => {
    setScale((s) => {
      const next = Math.min(s + ZOOM_STEP, ZOOM_MAX);
      clampOffset();
      return next;
    });
  };

  const zoomOut = () => {
    setScale((s) => {
      const next = Math.max(s - ZOOM_STEP, ZOOM_MIN);
      clampOffset();
      return next;
    });
  };

  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => scale > ZOOM_MIN,
    onMoveShouldSetPanResponder: (_evt, gesture) => {
      if (scale <= ZOOM_MIN) return false;
      return Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5;
    },
    onPanResponderMove: (_evt, gesture) => {
      setOffsetX(gesture.dx);
      setOffsetY(gesture.dy);
    },
    onPanResponderRelease: (_evt, gesture) => {
      setOffsetX((prev) => prev + gesture.dx);
      setOffsetY((prev) => prev + gesture.dy);
      clampOffset();
    },
  });

  return (
    <Modal
      visible
      animationType="fade"
      transparent
      onRequestClose={onClose}
      hardwareAccelerated>
      <View style={styles.backdrop}>
        <View style={styles.mediaWrap} {...panResponder.panHandlers}>
          {isImage && resolvedUrl ? (
            <View style={styles.imageWrap}>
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
              style={styles.mediaFill}
              loop={false}
              muted={false}
              autoplay
              isActive
              contentFit="contain"
              dynamicAspectRatio
              onPress={onClose}
            />
          ) : null}
        </View>

        {/* Caption below media */}
        {item.textContent ? (
          <View style={styles.captionWrap}>
            <Text style={styles.captionText}>{item.textContent}</Text>
          </View>
        ) : null}

        {/* Close button */}
        <Pressable
          accessibilityLabel="Close media viewer"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onClose}
          style={[
            styles.closeButton,
            {
              right: (insets?.right ?? 16) + 10,
              top: (insets?.top ?? 16) + 10,
            },
          ]}
        >
          <SymbolView
            name={{ ios: "xmark", android: "close", web: "close" }}
            size={24}
            tintColor="#FFFFFF"
          />
        </Pressable>

        {/* Zoom controls for images */}
        {isImage && (
          <View style={styles.zoomControls}>
            <Pressable
              accessibilityLabel="Zoom out"
              accessibilityRole="button"
              disabled={scale <= ZOOM_MIN}
              hitSlop={8}
              onPress={zoomOut}
              style={styles.zoomBtn}
            >
              <SymbolView
                name={{
                  ios: "minus.magnifyingglass",
                  android: "zoom_out",
                  web: "zoom_out",
                }}
                size={20}
                tintColor={
                  scale <= ZOOM_MIN
                    ? "rgba(255,255,255,0.4)"
                    : "#FFFFFF"
                }
              />
            </Pressable>
            <Pressable
              accessibilityLabel="Zoom in"
              accessibilityRole="button"
              disabled={scale >= ZOOM_MAX}
              hitSlop={8}
              onPress={zoomIn}
              style={styles.zoomBtn}
            >
              <SymbolView
                name={{
                  ios: "plus.magnifyingglass",
                  android: "zoom_in",
                  web: "zoom_in",
                }}
                size={20}
                tintColor={
                  scale >= ZOOM_MAX
                    ? "rgba(255,255,255,0.4)"
                    : "#FFFFFF"
                }
              />
            </Pressable>
          </View>
        )}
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
    flex: 1,
    justifyContent: "center",
    overflow: "hidden",
  },
  imageWrap: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
  },
  mediaFill: {
    height: "100%",
    width: "100%",
  },
  captionWrap: {
    alignSelf: "stretch",
    backgroundColor: "rgba(0,0,0,0.35)",
    bottom: 0,
    left: 0,
    paddingHorizontal: 16,
    paddingVertical: 10,
    position: "absolute",
    right: 0,
  },
  captionText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "500",
  },
  closeButton: {
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    borderRadius: 999,
    height: 36,
    justifyContent: "center",
    position: "absolute",
    right: 26,
    top: 26,
    width: 36,
    zIndex: 10,
  },
  zoomControls: {
    alignItems: "center",
    bottom: 0,
    flexDirection: "row",
    gap: 12,
    paddingBottom: 24,
    position: "absolute",
    width: "100%",
    zIndex: 10,
  },
  zoomBtn: {
    alignItems: "center",
    backgroundColor: "rgba(0,0,0,0.5)",
    borderRadius: 22,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
});
