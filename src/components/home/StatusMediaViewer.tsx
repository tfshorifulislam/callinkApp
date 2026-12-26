import { Image, type ImageErrorEventData } from "expo-image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Modal,
  StyleSheet,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
} from "react-native";

import {
  statusImageKey,
  statusVideoKey,
  statusVideoThumbKey,
} from "@/components/home/StatusMedia";
import { computeContainMediaBox } from "@/components/home/status-media-viewer-layout";
import { StatusVideoPlayer } from "@/components/shared/video/StatusVideoPlayer";
import { resolveVideoPosterUri } from "@/components/shared/video/video-transition-state";
import { Colors } from "@/constants/theme";
import {
  getStatusById,
  resolveStatusMediaUrl,
} from "@/services/api/statuses.api";
import {
  getCachedMediaUri,
  getCachedMediaUriSync,
} from "@/services/cache/offline-cache";
import {
  canAttemptMediaLoad,
  clearMediaLoadFailure,
  isWorkerMediaUrlExpired,
  logMediaRequestDiag,
  recordMediaLoadFailure,
  requestStatusMediaRefresh,
  resolveSessionStableMediaUri,
  stripMediaUrlToken,
} from "@/services/media/status-media-urls";
import { getCachedVideoMeta } from "@/services/media/video-meta";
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
  const [localMediaEntry, setLocalMediaEntry] = useState<{
    id: string;
    uri: string;
  } | null>(null);
  const [localThumbEntry, setLocalThumbEntry] = useState<{
    id: string;
    uri: string;
  } | null>(null);
  const [refreshedItem, setRefreshedItem] = useState<StatusItem | null>(null);
  const [failedImageUri, setFailedImageUri] = useState<string | null>(null);
  const [failedPosterState, setFailedPosterState] = useState<{
    id: string;
    uris: string[];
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

  const effectiveItem =
    refreshedItem && item && refreshedItem.id === item.id ? refreshedItem : item;
  const isImage = Boolean(
    effectiveItem &&
      effectiveItem.type === "image" &&
      effectiveItem.imageUrl,
  );
  const isVideo = Boolean(
    effectiveItem &&
      effectiveItem.type === "video" &&
      effectiveItem.videoUrl,
  );
  const mediaUrl =
    (isImage
      ? effectiveItem?.imageUrl
      : isVideo
        ? effectiveItem?.videoUrl
        : null) ?? null;
  const rawResolvedRemoteUrl = mediaUrl ? resolveStatusMediaUrl(mediaUrl) : null;
  const resolvedRemoteUrl = rawResolvedRemoteUrl
    ? resolveSessionStableMediaUri(rawResolvedRemoteUrl) ?? rawResolvedRemoteUrl
    : null;
  const mediaCacheKey =
    effectiveItem?.id && isVideo
      ? statusVideoKey(effectiveItem.id)
      : effectiveItem?.id && isImage
        ? statusImageKey(effectiveItem.id)
        : null;
  const thumbCacheKey =
    effectiveItem?.id && isVideo && !effectiveItem.imageUrl
      ? statusVideoThumbKey(effectiveItem.id)
      : null;
  const syncLocalUri =
    visible && mediaCacheKey ? getCachedMediaUriSync(mediaCacheKey) : null;
  const syncLocalThumbUri =
    visible && thumbCacheKey ? getCachedMediaUriSync(thumbCacheKey) : null;
  const localUri =
    (effectiveItem?.id && localMediaEntry?.id === effectiveItem.id
      ? localMediaEntry.uri
      : null) ?? syncLocalUri;
  const localThumbUri =
    (effectiveItem?.id && localThumbEntry?.id === effectiveItem.id
      ? localThumbEntry.uri
      : null) ?? syncLocalThumbUri;
  const resolvedUrl = localUri ?? resolvedRemoteUrl;

  useEffect(() => {
    if (!visible || !item?.id) return;
    let active = true;
    const key =
      item.type === "video"
        ? statusVideoKey(item.id)
        : item.type === "image"
          ? statusImageKey(item.id)
          : null;
    if (key) {
      void getCachedMediaUri(key).then((uri) => {
        if (active && uri) {
          setLocalMediaEntry({ id: item.id, uri });
        }
      });
    }
    if (item.type === "video" && !item.imageUrl) {
      void getCachedMediaUri(statusVideoThumbKey(item.id)).then((uri) => {
        if (active && uri) {
          setLocalThumbEntry({ id: item.id, uri });
        }
      });
    }
    return () => {
      active = false;
    };
  }, [visible, item?.id, item?.type, item?.imageUrl]);

  const targetStatusId = item?.id ?? null;
  const handleAuthOrExpired = useCallback(() => {
    if (!targetStatusId || localUri) return;
    void requestStatusMediaRefresh(targetStatusId, getStatusById).then((fresh) => {
      if (fresh) {
        setFailedImageUri(null);
        setRefreshedItem(fresh);
      }
    });
  }, [localUri, targetStatusId]);

  useEffect(() => {
    if (!visible || !resolvedUrl || localUri) return;
    if (/^https?:\/\//i.test(resolvedUrl)) {
      logMediaRequestDiag({
        component: isVideo ? "StatusMediaViewer:video" : "StatusMediaViewer:image",
        url: resolvedUrl,
        requestType: isVideo ? "GET+Range" : "GET",
        reason: "fullscreen_open",
        statusId: targetStatusId ?? undefined,
      });
    }
  }, [isVideo, localUri, resolvedUrl, targetStatusId, visible]);

  const rawVideoPreviewUrl =
    isVideo && effectiveItem?.videoPreviewUrl
      ? resolveStatusMediaUrl(effectiveItem.videoPreviewUrl)
      : null;

  useEffect(() => {
    if (!visible) return;
    if (
      (!localUri && resolvedRemoteUrl && isWorkerMediaUrlExpired(resolvedRemoteUrl)) ||
      (rawVideoPreviewUrl && isWorkerMediaUrlExpired(rawVideoPreviewUrl))
    ) {
      handleAuthOrExpired();
    }
  }, [handleAuthOrExpired, localUri, rawVideoPreviewUrl, resolvedRemoteUrl, visible]);

  const imageSource = useMemo(() => {
    if (!resolvedUrl) return undefined;
    if (!localUri && (failedImageUri === resolvedUrl || !canAttemptMediaLoad(resolvedUrl))) {
      return undefined;
    }
    return {
      uri: resolvedUrl,
      cacheKey:
        !localUri && /^https?:\/\//i.test(resolvedUrl)
          ? stripMediaUrlToken(resolvedUrl)
          : undefined,
    };
  }, [failedImageUri, localUri, resolvedUrl]);

  const handleImageError = useCallback(
    (event: ImageErrorEventData) => {
      if (!resolvedUrl || localUri) return;
      const decision = recordMediaLoadFailure(resolvedUrl, event.error);
      setFailedImageUri(resolvedUrl);
      if (decision.kind === "auth_expired") {
        handleAuthOrExpired();
      }
    },
    [handleAuthOrExpired, localUri, resolvedUrl],
  );

  const handlePosterError = useCallback(
    (uri: string) => {
      if (!itemId || !uri) return;
      setFailedPosterState((prev) => {
        if (prev?.id === itemId) {
          if (prev.uris.includes(uri)) return prev;
          return { id: itemId, uris: [...prev.uris, uri] };
        }
        return { id: itemId, uris: [uri] };
      });
    },
    [itemId],
  );

  const failedPosterUriSet = useMemo(
    () =>
      failedPosterState?.id === itemId
        ? new Set(failedPosterState.uris)
        : new Set<string>(),
    [failedPosterState, itemId],
  );

  if (!visible || !item) return null;

  const metadataVideoRatio =
    typeof effectiveItem?.videoWidth === "number" &&
    Number.isFinite(effectiveItem.videoWidth) &&
    effectiveItem.videoWidth > 0 &&
    typeof effectiveItem?.videoHeight === "number" &&
    Number.isFinite(effectiveItem.videoHeight) &&
    effectiveItem.videoHeight > 0
      ? effectiveItem.videoWidth / effectiveItem.videoHeight
      : null;
  const activeVideoRatio =
    (videoAspectRatioEntry?.id === item.id ? videoAspectRatioEntry.ratio : null) ??
    metadataVideoRatio;
  const videoStyle =
    computeContainMediaBox(screenWidth, screenHeight, activeVideoRatio) ??
    styles.mediaFill;

  const cachedVideoMeta = isVideo
    ? ((resolvedUrl ? getCachedVideoMeta(resolvedUrl) : undefined) ??
      (resolvedRemoteUrl && resolvedRemoteUrl !== resolvedUrl
        ? getCachedVideoMeta(resolvedRemoteUrl)
        : undefined))
    : undefined;
  const stableVideoPreviewUrl = rawVideoPreviewUrl
    ? (resolveSessionStableMediaUri(rawVideoPreviewUrl) ?? rawVideoPreviewUrl)
    : null;
  const remoteVideoThumbUrl =
    isVideo && effectiveItem?.imageUrl
      ? resolveStatusMediaUrl(effectiveItem.imageUrl)
      : null;
  const viewerPosterUri = isVideo
    ? resolveVideoPosterUri({
        candidates: [
          localThumbUri,
          cachedVideoMeta?.thumbnailUri,
          stableVideoPreviewUrl,
          remoteVideoThumbUrl,
        ],
        failedUris: failedPosterUriSet,
        canAttempt: canAttemptMediaLoad,
      })
    : null;
  const viewerPosterSource = viewerPosterUri
    ? {
        uri: viewerPosterUri,
        cacheKey: /^https?:\/\//i.test(viewerPosterUri)
          ? stripMediaUrlToken(viewerPosterUri)
          : undefined,
      }
    : (cachedVideoMeta?.thumbnail ?? null);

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
          {isImage && imageSource ? (
            <View
              style={styles.imageWrap}
              onTouchStart={onTouchStart}
              onTouchMove={onTouchMove}
              onTouchEnd={onTouchEnd}
              onTouchCancel={onTouchEnd}
            >
              <Image
                source={imageSource}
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
                cachePolicy="memory-disk"
                recyclingKey={item.id}
                onLoad={() => {
                  if (resolvedUrl) clearMediaLoadFailure(resolvedUrl);
                }}
                onError={handleImageError}
              />
            </View>
          ) : null}
          {isVideo && resolvedUrl ? (
            <StatusVideoPlayer
              uri={resolvedUrl}
              videoId={item.id}
              style={videoStyle}
              loop={false}
              muted={false}
              autoplay
              isActive
              contentFit="contain"
              posterSource={viewerPosterSource}
              posterRecyclingKey={`${item.id}:viewer`}
              onPosterError={handlePosterError}
              onAspectRatioResolved={handleVideoAspectRatioResolved}
              onAuthOrExpired={handleAuthOrExpired}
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
    backgroundColor: Colors.light.mediaBackground,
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
