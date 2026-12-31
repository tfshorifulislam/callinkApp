import { Image, type ImageLoadEventData } from "expo-image";
import type { VideoThumbnail } from "expo-video";
import { SymbolView } from "expo-symbols";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  PixelRatio,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";

import { StatusAudioPlayer } from "@/components/home/StatusAudioPlayer";
import { buildMediaBoxSizingStyle } from "@/components/home/status-media-layout";
import { ManagedRemoteImage } from "@/components/shared/ManagedRemoteImage";
import { StatusVideoPlayer } from "@/components/shared/video/StatusVideoPlayer";
import { Colors, withAlpha } from "@/constants/theme";
import {
  POSTER_FADE_DURATION_MS,
  resolveStableAspectRatio,
  resolveVideoPosterUri,
  shouldShowPosterOverlay,
} from "@/components/shared/video/video-transition-state";
import { useTheme } from "@/hooks/use-theme";
import { getStatusById } from "@/services/api/statuses.api";
import {
  canAttemptMediaLoad,
  isWorkerMediaUrlExpired,
  requestStatusMediaRefresh,
  resolveSessionStableMediaUri,
  statusVideoThumbKey,
  stripMediaUrlToken,
} from "@/services/media/status-media-urls";
import { getCachedMediaUri } from "@/services/cache/offline-cache";
import {
  extractVideoThumbnailSerialized,
  getCachedVideoMeta,
} from "@/services/media/video-meta";
import type { StatusItem } from "@/types/chat";

const imageAspectRatioCache = new Map<string, number>();
export const FEED_VIDEO_BUFFER_SECONDS = 15;

export function statusImageKey(statusId: string): string {
  return `status-image:${statusId}`;
}

export function statusVideoKey(statusId: string): string {
  return `status-video:${statusId}`;
}

export function statusAudioKey(statusId: string): string {
  return `status-audio:${statusId}`;
}

export { statusVideoThumbKey };

export interface StatusMediaProps {
  item: StatusItem;
  localVideoUri?: string;
  localImageUri?: string;
  localAudioUri?: string;
  remoteVideoUrl?: string;
  remoteImageUrl?: string;
  remoteAudioUrl?: string;
  mediaUnavailableOffline: boolean;
  isActiveVideo: boolean;
  isActiveAudio: boolean;
  shouldMountVideo: boolean;
  cachedVideoAspectRatio?: number;
  videoMuted: boolean;
  onToggleMute: () => void;
  onAudioPlaybackStart: (item: StatusItem) => void;
  onOpenMedia?: (item: StatusItem) => void;
  onVideoAspectRatio?: (postId: string, ratio: number) => void;
  onRegisterVideoSurface?: (
    postId: string,
    ref: ComponentRef<typeof View> | null,
  ) => void;
}

/**
 * Renders the visual/audio attachment of a Status post: adaptive-ratio image,
 * bounded feed video player with mute toggle, custom audio waveform player, and
 * attached music badge.
 */
export const StatusMedia = memo(function StatusMedia({
  item,
  localVideoUri,
  localImageUri,
  localAudioUri,
  remoteVideoUrl,
  remoteImageUrl,
  remoteAudioUrl,
  mediaUnavailableOffline,
  isActiveVideo,
  isActiveAudio,
  shouldMountVideo,
  cachedVideoAspectRatio,
  videoMuted,
  onToggleMute,
  onAudioPlaybackStart,
  onOpenMedia,
  onVideoAspectRatio,
  onRegisterVideoSurface,
}: StatusMediaProps) {
  const theme = useTheme();
  const [imageRatioEntry, setImageRatioEntry] = useState<{
    id: string;
    ratio: number;
  } | null>(null);
  const windowWidth = Dimensions.get("window").width;
  // StatusCard postRow horizontal padding (32) + avatarRail (40) + gap (12) = 84.
  const effectiveMediaWidth = Math.max(0, windowWidth - 84);
  const mediaBoxRef = useRef<ComponentRef<typeof View>>(null);
  const handleMediaBoxLayout = useCallback(() => {
    if (onRegisterVideoSurface && item.type === "video") {
      onRegisterVideoSurface(item.id, mediaBoxRef.current);
    }
  }, [item.id, item.type, onRegisterVideoSurface]);
  useEffect(() => {
    if (!onRegisterVideoSurface || item.type !== "video") return;
    onRegisterVideoSurface(item.id, mediaBoxRef.current);
    return () => {
      onRegisterVideoSurface(item.id, null);
    };
  }, [item.id, item.type, onRegisterVideoSurface]);
  const [refreshedVideoEntry, setRefreshedVideoEntry] = useState<{
    id: string;
    url: string;
    previewUrl?: string | null;
  } | null>(null);
  const rawFallbackVideoUrl =
    item.type === "video" && item.videoUrl
      ? refreshedVideoEntry?.id === item.id
        ? refreshedVideoEntry.url
        : (remoteVideoUrl ?? item.videoUrl)
      : null;
  const fallbackVideoUrl =
    (rawFallbackVideoUrl
      ? resolveSessionStableMediaUri(rawFallbackVideoUrl) ?? rawFallbackVideoUrl
      : null);
  const videoUri =
    item.type === "video" && item.videoUrl
      ? (localVideoUri ?? fallbackVideoUrl)
      : null;
  const cachedVideoMeta =
    (videoUri ? getCachedVideoMeta(videoUri) : undefined) ??
    (fallbackVideoUrl && fallbackVideoUrl !== videoUri
      ? getCachedVideoMeta(fallbackVideoUrl)
      : undefined);
  const [videoThumbState, setVideoThumbState] = useState<{
    uri: string;
    thumbnail: VideoThumbnail | null;
    aspectRatio: number | null;
    resolved: boolean;
  } | null>(null);
  const [firstFrameReadyUri, setFirstFrameReadyUri] = useState<string | null>(
    null,
  );
  const [posterFadeDoneUri, setPosterFadeDoneUri] = useState<string | null>(
    null,
  );
  const [failedPosterState, setFailedPosterState] = useState<{
    id: string;
    uris: string[];
  } | null>(null);
  const [errorVideoUri, setErrorVideoUri] = useState<string | null>(null);
  const [overlayOpacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!shouldMountVideo) {
      overlayOpacity.stopAnimation();
      overlayOpacity.setValue(1);
      setFirstFrameReadyUri((prev) => (prev === null ? prev : null));
      setPosterFadeDoneUri((prev) => (prev === null ? prev : null));
      setErrorVideoUri((prev) => (prev === null ? prev : null));
    }
  }, [overlayOpacity, shouldMountVideo]);

  const activePlayerUri = videoUri;

  const handleVideoAuthOrExpired = useCallback(() => {
    if (item.isReadOnly || localVideoUri || mediaUnavailableOffline) return;
    void requestStatusMediaRefresh(item.id, getStatusById).then((fresh) => {
      if (fresh?.videoUrl && !isWorkerMediaUrlExpired(fresh.videoUrl)) {
        setRefreshedVideoEntry({
          id: item.id,
          url: fresh.videoUrl,
          previewUrl: fresh.videoPreviewUrl ?? null,
        });
      }
    });
  }, [item.id, item.isReadOnly, localVideoUri, mediaUnavailableOffline]);

  const rawVideoPreviewUrl =
    item.type === "video"
      ? refreshedVideoEntry?.id === item.id && refreshedVideoEntry.previewUrl
        ? refreshedVideoEntry.previewUrl
        : (item.videoPreviewUrl ?? null)
      : null;

  useEffect(() => {
    if (
      item.type !== "video" ||
      !videoUri ||
      mediaUnavailableOffline ||
      item.imageUrl ||
      Platform.OS === "web"
    ) {
      return;
    }
    if (
      isWorkerMediaUrlExpired(videoUri) ||
      (rawVideoPreviewUrl && isWorkerMediaUrlExpired(rawVideoPreviewUrl))
    ) {
      handleVideoAuthOrExpired();
      return;
    }
    if (localImageUri || remoteImageUrl) {
      return;
    }
    const existing =
      getCachedVideoMeta(videoUri) ??
      (fallbackVideoUrl && fallbackVideoUrl !== videoUri
        ? getCachedVideoMeta(fallbackVideoUrl)
        : undefined);
    if (existing?.thumbnail || existing?.thumbnailUri) {
      if (existing.aspectRatio && !cachedVideoAspectRatio) {
        onVideoAspectRatio?.(item.id, existing.aspectRatio);
      }
      return;
    }
    // Extract thumbnails strictly from local cached files only — never issue
    // remote MediaMetadataRetriever HTTP requests that bypass ExoPlayer's
    // SimpleCache or compete with CDN Range requests.
    if (
      !localVideoUri ||
      /^https?:\/\//i.test(localVideoUri) ||
      !canAttemptMediaLoad(localVideoUri)
    ) {
      return;
    }
    let active = true;
    void getCachedMediaUri(statusVideoThumbKey(item.id)).then((savedThumb) => {
      if (!active || savedThumb) return;
      void extractVideoThumbnailSerialized(localVideoUri, () => active).then(
        (result) => {
          if (!active) return;
          if (result.aspectRatio && !cachedVideoAspectRatio) {
            onVideoAspectRatio?.(item.id, result.aspectRatio);
          }
          setVideoThumbState({
            uri: localVideoUri,
            thumbnail: result.thumbnail,
            aspectRatio: result.aspectRatio,
            resolved: true,
          });
        },
      );
    });
    return () => {
      active = false;
    };
  }, [
    cachedVideoAspectRatio,
    fallbackVideoUrl,
    handleVideoAuthOrExpired,
    item.id,
    item.imageUrl,
    item.type,
    localImageUri,
    localVideoUri,
    mediaUnavailableOffline,
    onVideoAspectRatio,
    rawVideoPreviewUrl,
    remoteImageUrl,
    videoUri,
  ]);

  const handleFirstFrameRender = useCallback(() => {
    if (shouldMountVideo && activePlayerUri) {
      setErrorVideoUri(null);
      setFirstFrameReadyUri(activePlayerUri);
      overlayOpacity.stopAnimation();
      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: POSTER_FADE_DURATION_MS,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          setPosterFadeDoneUri(activePlayerUri);
        }
      });
    }
  }, [activePlayerUri, overlayOpacity, shouldMountVideo]);

  const handleFirstFrameReset = useCallback(() => {
    overlayOpacity.stopAnimation();
    overlayOpacity.setValue(1);
    setFirstFrameReadyUri(null);
    setPosterFadeDoneUri(null);
  }, [overlayOpacity]);

  const handleVideoError = useCallback(() => {
    if (activePlayerUri) {
      setErrorVideoUri(activePlayerUri);
    }
  }, [activePlayerUri]);

  const handleAspectRatioResolved = useCallback(
    (ratio: number) => {
      if (!Number.isFinite(ratio) || ratio <= 0) return;
      if (
        cachedVideoAspectRatio &&
        Math.abs(cachedVideoAspectRatio - ratio) < 0.02
      ) {
        return;
      }
      if (
        typeof item.videoWidth === "number" &&
        item.videoWidth > 0 &&
        typeof item.videoHeight === "number" &&
        item.videoHeight > 0
      ) {
        return;
      }
      onVideoAspectRatio?.(item.id, ratio);
    },
    [
      cachedVideoAspectRatio,
      item.id,
      item.videoHeight,
      item.videoWidth,
      onVideoAspectRatio,
    ],
  );

  const handleAudioStart = useCallback(() => {
    onAudioPlaybackStart(item);
  }, [item, onAudioPlaybackStart]);

  const handleImageLoad = useCallback(
    (event: ImageLoadEventData) => {
      const { width, height } = event.source ?? {};
      if (!width || !height) return;
      const ratio = width / height;
      const nextRatio = ratio < 1 ? Math.max(ratio, 4 / 5) : ratio;
      imageAspectRatioCache.set(item.id, nextRatio);
      setImageRatioEntry({ id: item.id, ratio: nextRatio });
    },
    [item.id],
  );

  const [posterRatioEntry, setPosterRatioEntry] = useState<{
    id: string;
    ratio: number;
  } | null>(null);
  const handlePosterLoad = useCallback(
    (event: ImageLoadEventData) => {
      if (
        typeof item.videoWidth === "number" &&
        item.videoWidth > 0 &&
        typeof item.videoHeight === "number" &&
        item.videoHeight > 0
      ) {
        return;
      }
      const { width, height } = event.source ?? {};
      if (!width || !height) return;
      const ratio = width / height;
      if (!Number.isFinite(ratio) || ratio <= 0) return;
      setPosterRatioEntry({ id: item.id, ratio });
      if (!cachedVideoAspectRatio) {
        onVideoAspectRatio?.(item.id, ratio);
      }
    },
    [
      cachedVideoAspectRatio,
      item.id,
      item.videoHeight,
      item.videoWidth,
      onVideoAspectRatio,
    ],
  );

  const handleOpenMedia = useMemo(
    () =>
      !item.isReadOnly && onOpenMedia ? () => onOpenMedia(item) : undefined,
    [item, onOpenMedia],
  );

  const imageAspectRatio =
    imageAspectRatioCache.get(item.id) ??
    (imageRatioEntry?.id === item.id ? imageRatioEntry.ratio : null);

  const mediaSurfaceStyle = useMemo(
    () => ({
      backgroundColor: theme.backgroundElement,
      borderColor: theme.border,
    }),
    [theme.backgroundElement, theme.border],
  );

  const imageBoxStyle = useMemo(
    () => [
      styles.mediaBox,
      mediaSurfaceStyle,
      buildMediaBoxSizingStyle(
        effectiveMediaWidth,
        imageAspectRatio ?? 4 / 5,
        PixelRatio.roundToNearestPixel,
      ),
    ],
    [effectiveMediaWidth, imageAspectRatio, mediaSurfaceStyle],
  );

  const unavailableMediaPlaceholder = (
    <View style={imageBoxStyle}>
      <View
        style={[
          styles.videoPlaceholder,
          { backgroundColor: theme.backgroundElement },
        ]}
      >
        <SymbolView
          name={{
            ios: "exclamationmark.triangle",
            android: "warning",
            web: "warning",
          }}
          size={28}
          tintColor={theme.textSecondary}
        />
      </View>
    </View>
  );

  const imageExpiresAt = Date.parse(item.expiresAt);
  const imageKey =
    item.type === "image" && item.imageUrl ? statusImageKey(item.id) : null;

  const failedPosterUriSet = useMemo(
    () =>
      failedPosterState?.id === item.id
        ? new Set(failedPosterState.uris)
        : new Set<string>(),
    [failedPosterState, item.id],
  );
  const stableVideoPreviewUrl = rawVideoPreviewUrl
    ? (resolveSessionStableMediaUri(rawVideoPreviewUrl) ?? rawVideoPreviewUrl)
    : null;
  const posterUri = resolveVideoPosterUri({
    candidates: [
      localImageUri,
      cachedVideoMeta?.thumbnailUri,
      stableVideoPreviewUrl,
      remoteImageUrl,
    ],
    failedUris: failedPosterUriSet,
    canAttempt: canAttemptMediaLoad,
  });
  const handlePosterError = useCallback(() => {
    if (!posterUri) return;
    if (isWorkerMediaUrlExpired(posterUri)) {
      handleVideoAuthOrExpired();
    }
    setFailedPosterState((prev) => {
      if (prev?.id === item.id) {
        if (prev.uris.includes(posterUri)) return prev;
        return { id: item.id, uris: [...prev.uris, posterUri] };
      }
      return { id: item.id, uris: [posterUri] };
    });
  }, [handleVideoAuthOrExpired, item.id, posterUri]);
  const thumbMatches =
    videoThumbState !== null &&
    (videoThumbState.uri === videoUri ||
      (fallbackVideoUrl !== null && videoThumbState.uri === fallbackVideoUrl));
  const resolvedThumb =
    cachedVideoMeta?.thumbnail ??
    (thumbMatches ? videoThumbState.thumbnail : null);
  const metadataAspectRatio =
    typeof item.videoWidth === "number" &&
    Number.isFinite(item.videoWidth) &&
    item.videoWidth > 0 &&
    typeof item.videoHeight === "number" &&
    Number.isFinite(item.videoHeight) &&
    item.videoHeight > 0
      ? item.videoWidth / item.videoHeight
      : null;
  const posterAspectRatio =
    posterRatioEntry?.id === item.id ? posterRatioEntry.ratio : null;
  const initialVideoAspectRatio =
    metadataAspectRatio ??
    posterAspectRatio ??
    cachedVideoMeta?.aspectRatio ??
    (thumbMatches ? videoThumbState.aspectRatio : null);
  const videoBoxAspectRatio = resolveStableAspectRatio(
    cachedVideoAspectRatio,
    initialVideoAspectRatio,
  );
  const hasFirstFrame =
    shouldMountVideo &&
    Boolean(activePlayerUri) &&
    firstFrameReadyUri === activePlayerUri;
  const hasPlayerError =
    shouldMountVideo &&
    Boolean(activePlayerUri) &&
    errorVideoUri === activePlayerUri;
  const showInitialVideoSpinner =
    shouldMountVideo && !hasFirstFrame && !hasPlayerError;
  const hasPosterVisual = Boolean(posterUri || resolvedThumb);
  const showOverlayBase = shouldShowPosterOverlay({
    hasRenderedFirstFrame: hasFirstFrame,
    hasPosterSource: hasPosterVisual,
    playerStatus: hasPlayerError ? "error" : undefined,
  });
  const keepOverlayMounted =
    !hasPlayerError &&
    (!shouldMountVideo ||
      (hasPosterVisual &&
        (showOverlayBase ||
          (Boolean(activePlayerUri) && posterFadeDoneUri !== activePlayerUri))));
  const isExtractingLocalThumb =
    Boolean(localVideoUri) &&
    !cachedVideoMeta &&
    !(thumbMatches && videoThumbState.resolved);
  const thumbLoading =
    !posterUri &&
    !resolvedThumb &&
    (shouldMountVideo || isExtractingLocalThumb);

  let mediaContent: React.ReactNode = null;

  if (item.type === "text" || item.type === "poll") {
    mediaContent = null;
  } else if (item.type === "video" && item.videoUrl && activePlayerUri) {
    mediaContent = mediaUnavailableOffline ? (
      unavailableMediaPlaceholder
    ) : (
      <View
        ref={mediaBoxRef}
        collapsable={false}
        onLayout={handleMediaBoxLayout}
        style={[
          styles.mediaBox,
          mediaSurfaceStyle,
          buildMediaBoxSizingStyle(
            effectiveMediaWidth,
            videoBoxAspectRatio,
            PixelRatio.roundToNearestPixel,
          ),
        ]}
      >
        {shouldMountVideo ? (
          <StatusVideoPlayer
            uri={activePlayerUri}
            videoId={item.id}
            style={styles.mediaFill}
            loop={false}
            muted={videoMuted}
            isActive={isActiveVideo}
            contentFit="cover"
            forwardBufferSeconds={FEED_VIDEO_BUFFER_SECONDS}
            onAspectRatioResolved={handleAspectRatioResolved}
            onFirstFrameRender={handleFirstFrameRender}
            onFirstFrameReset={handleFirstFrameReset}
            onError={handleVideoError}
            onAuthOrExpired={handleVideoAuthOrExpired}
            onPress={handleOpenMedia}
          />
        ) : null}
        <Animated.View
          pointerEvents={
            hasFirstFrame || shouldMountVideo ? "none" : "auto"
          }
          style={[
            StyleSheet.absoluteFill,
            !keepOverlayMounted && styles.hiddenPosterOverlay,
            { opacity: keepOverlayMounted ? overlayOpacity : 0 },
          ]}
        >
          <Pressable
            accessibilityLabel="Open video viewer"
            accessibilityRole="button"
            disabled={shouldMountVideo}
            onPress={handleOpenMedia}
            style={StyleSheet.absoluteFill}
          >
            {posterUri ? (
              <Image
                source={{
                  uri: posterUri,
                  cacheKey: /^https?:\/\//i.test(posterUri)
                    ? stripMediaUrlToken(posterUri)
                    : undefined,
                }}
                style={styles.mediaFill}
                contentFit="cover"
                cachePolicy={item.isReadOnly ? "none" : "memory-disk"}
                transition={0}
                recyclingKey={`${item.id}:poster`}
                onLoad={handlePosterLoad}
                onError={handlePosterError}
              />
            ) : resolvedThumb ? (
              <Image
                source={resolvedThumb}
                style={styles.mediaFill}
                contentFit="cover"
                transition={0}
                recyclingKey={`${item.id}:thumb`}
              />
            ) : (
              <View
                style={[
                  styles.videoPlaceholder,
                  { backgroundColor: theme.backgroundElement },
                ]}
              >
                {thumbLoading ? (
                  <ActivityIndicator color={theme.textSecondary} />
                ) : null}
              </View>
            )}
            {!shouldMountVideo ? (
              <View pointerEvents="none" style={styles.inactivePlayBadge}>
                <SymbolView
                  name={{
                    ios: "play.fill",
                    android: "play_arrow",
                    web: "play_arrow",
                  }}
                  size={24}
                  tintColor={Colors.light.onMedia}
                />
              </View>
            ) : null}
          </Pressable>
        </Animated.View>
        {showInitialVideoSpinner ? (
          <View pointerEvents="none" style={styles.initialVideoSpinnerOverlay}>
            <View style={styles.initialVideoSpinnerBadge}>
              <ActivityIndicator size="small" color={Colors.light.onMedia} />
            </View>
          </View>
        ) : null}
        {shouldMountVideo ? (
          <Pressable
            accessibilityLabel={videoMuted ? "Unmute video" : "Mute video"}
            accessibilityRole="button"
            onPress={onToggleMute}
            style={({ pressed }) => [
              styles.muteButton,
              pressed && styles.mutePressed,
            ]}
            hitSlop={8}
          >
            <SymbolView
              name={{
                ios: videoMuted ? "speaker.slash.fill" : "speaker.wave.2.fill",
                android: videoMuted ? "volume_off" : "volume_up",
                web: videoMuted ? "volume_off" : "volume_up",
              }}
              size={18}
              tintColor={Colors.light.onMedia}
            />
          </Pressable>
        ) : null}
      </View>
    );
  } else if (
    item.type === "audio" &&
    (localAudioUri || remoteAudioUrl || item.audioUrl)
  ) {
    mediaContent = (
      <View style={styles.audioMediaBox}>
        <StatusAudioPlayer
          postId={item.id}
          audioUrl={remoteAudioUrl ?? item.audioUrl ?? ""}
          localUri={localAudioUri}
          durationSeconds={item.audioDurationSeconds}
          waveform={item.audioWaveform}
          isActive={isActiveAudio}
          offlineError={
            mediaUnavailableOffline ? "Audio unavailable offline" : null
          }
          onPlaybackStart={handleAudioStart}
        />
      </View>
    );
  } else if (item.imageUrl) {
    if (mediaUnavailableOffline) {
      mediaContent = unavailableMediaPlaceholder;
    } else if (remoteImageUrl && imageKey) {
      mediaContent = item.isReadOnly ? (
        <View onLayout={handleMediaBoxLayout} style={imageBoxStyle}>
          <Image
            source={{ uri: remoteImageUrl }}
            style={[
              styles.mediaFill,
              !imageAspectRatio && styles.hiddenBeforeMeasure,
            ]}
            contentFit="cover"
            cachePolicy="none"
            transition={0}
            recyclingKey={item.id}
            onLoad={handleImageLoad}
          />
        </View>
      ) : (
        <Pressable
          accessibilityLabel="Open image viewer"
          accessibilityRole="button"
          onPress={handleOpenMedia}
          style={({ pressed }) => [
            styles.mediaPressable,
            pressed && styles.mediaPressed,
          ]}
        >
          <View onLayout={handleMediaBoxLayout} style={imageBoxStyle}>
            <ManagedRemoteImage
              cacheKey={imageKey}
              statusId={item.id}
              url={remoteImageUrl}
              scope="status"
              expiresAt={Number.isFinite(imageExpiresAt) ? imageExpiresAt : null}
              preloadedLocalUri={localImageUri}
              style={[
                styles.mediaFill,
                !imageAspectRatio && styles.hiddenBeforeMeasure,
              ]}
              contentFit="cover"
              recyclingKey={item.id}
              onLoad={handleImageLoad}
            />
          </View>
        </Pressable>
      );
    } else if (localImageUri) {
      mediaContent = (
        <Pressable
          accessibilityLabel="Open image viewer"
          accessibilityRole="button"
          onPress={handleOpenMedia}
          style={({ pressed }) => [
            styles.mediaPressable,
            pressed && styles.mediaPressed,
          ]}
        >
          <View onLayout={handleMediaBoxLayout} style={imageBoxStyle}>
            <Image
              source={{ uri: localImageUri }}
              style={[
                styles.mediaFill,
                !imageAspectRatio && styles.hiddenBeforeMeasure,
              ]}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
              recyclingKey={item.id}
              onLoad={handleImageLoad}
            />
          </View>
        </Pressable>
      );
    } else {
      mediaContent = unavailableMediaPlaceholder;
    }
  } else {
    mediaContent = unavailableMediaPlaceholder;
  }

  return mediaContent;
});

const styles = StyleSheet.create({
  mediaBox: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
    marginTop: 10,
    overflow: "hidden",
    width: "100%",
  },
  audioMediaBox: {
    marginTop: 10,
    width: "100%",
  },
  videoMediaBox: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 10,
    overflow: "hidden",
    width: "100%",
  },
  videoFill: {
    width: "100%",
  },
  muteButton: {
    backgroundColor: Colors.light.mediaControlBg,
    borderRadius: 999,
    bottom: 10,
    padding: 7,
    position: "absolute",
    right: 10,
  },
  mutePressed: {
    opacity: 0.75,
  },
  mediaPressable: {
    width: "100%",
  },
  mediaPressed: {
    opacity: 0.92,
  },
  mediaFill: {
    alignSelf: "stretch",
    height: "100%",
    width: "100%",
  },
  hiddenBeforeMeasure: {
    opacity: 0,
  },
  hiddenPosterOverlay: {
    opacity: 0,
  },
  videoPlaceholder: {
    alignItems: "center",
    height: "100%",
    justifyContent: "center",
    width: "100%",
  },
  inactivePlayBadge: {
    alignItems: "center",
    backgroundColor: withAlpha(Colors.light.callBg, 0.68),
    borderRadius: 999,
    height: 48,
    justifyContent: "center",
    left: "50%",
    marginLeft: -24,
    marginTop: -24,
    position: "absolute",
    top: "50%",
    width: 48,
  },
  initialVideoSpinnerOverlay: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  initialVideoSpinnerBadge: {
    alignItems: "center",
    backgroundColor: withAlpha(Colors.light.callBg, 0.56),
    borderRadius: 999,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
});






