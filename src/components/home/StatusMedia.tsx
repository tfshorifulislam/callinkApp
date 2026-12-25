import { Image, type ImageLoadEventData } from "expo-image";
import type { VideoThumbnail } from "expo-video";
import { SymbolView } from "expo-symbols";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from "react-native";

import { StatusAudioPlayer } from "@/components/home/StatusAudioPlayer";
import { ManagedRemoteImage } from "@/components/shared/ManagedRemoteImage";
import { StatusVideoPlayer } from "@/components/shared/video/StatusVideoPlayer";
import { useTheme } from "@/hooks/use-theme";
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
}: StatusMediaProps) {
  const theme = useTheme();
  const [imageRatioEntry, setImageRatioEntry] = useState<{
    id: string;
    ratio: number;
  } | null>(null);
  const videoUri =
    item.type === "video" && item.videoUrl
      ? (localVideoUri ?? remoteVideoUrl ?? item.videoUrl)
      : null;
  const cachedVideoMeta = videoUri ? getCachedVideoMeta(videoUri) : undefined;
  const [videoThumbState, setVideoThumbState] = useState<{
    uri: string;
    thumbnail: VideoThumbnail | null;
    aspectRatio: number | null;
    resolved: boolean;
  } | null>(null);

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
    const existing = getCachedVideoMeta(videoUri);
    if (existing?.thumbnail) {
      if (existing.aspectRatio && !cachedVideoAspectRatio) {
        onVideoAspectRatio?.(item.id, existing.aspectRatio);
      }
      return;
    }
    let active = true;
    void extractVideoThumbnailSerialized(videoUri).then((result) => {
      if (!active) return;
      if (result.aspectRatio && !cachedVideoAspectRatio) {
        onVideoAspectRatio?.(item.id, result.aspectRatio);
      }
      setVideoThumbState({
        uri: videoUri,
        thumbnail: result.thumbnail,
        aspectRatio: result.aspectRatio,
        resolved: true,
      });
    });
    return () => {
      active = false;
    };
  }, [
    cachedVideoAspectRatio,
    item.id,
    item.imageUrl,
    item.type,
    mediaUnavailableOffline,
    onVideoAspectRatio,
    videoUri,
  ]);

  const handleAspectRatioResolved = useCallback(
    (ratio: number) => {
      onVideoAspectRatio?.(item.id, ratio);
    },
    [item.id, onVideoAspectRatio],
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

  const handleOpenMedia = useMemo(
    () => (onOpenMedia ? () => onOpenMedia(item) : undefined),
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
      { aspectRatio: imageAspectRatio ?? 4 / 5 },
    ],
    [imageAspectRatio, mediaSurfaceStyle],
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

  let mediaContent: React.ReactNode = null;

  if (item.type === "text") {
    mediaContent = null;
  } else if (item.type === "video" && item.videoUrl) {
    mediaContent = mediaUnavailableOffline ? (
      unavailableMediaPlaceholder
    ) : shouldMountVideo ? (
      <View style={[styles.videoMediaBox, mediaSurfaceStyle]}>
        <StatusVideoPlayer
          uri={localVideoUri ?? remoteVideoUrl ?? item.videoUrl}
          style={styles.videoFill}
          loop={false}
          muted={videoMuted}
          isActive={isActiveVideo}
          contentFit="contain"
          forwardBufferSeconds={FEED_VIDEO_BUFFER_SECONDS}
          dynamicAspectRatio
          initialAspectRatio={cachedVideoAspectRatio ?? null}
          onAspectRatioResolved={handleAspectRatioResolved}
          onPress={handleOpenMedia}
        />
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
            tintColor="#FFFFFF"
          />
        </Pressable>
      </View>
    ) : (
      (() => {
        const posterUri = localImageUri ?? remoteImageUrl ?? null;
        const resolvedThumb =
          cachedVideoMeta?.thumbnail ??
          (videoThumbState?.uri === videoUri ? videoThumbState.thumbnail : null);
        const thumbLoading =
          !posterUri &&
          !cachedVideoMeta &&
          !(videoThumbState?.uri === videoUri && videoThumbState.resolved);
        const boxAspectRatio =
          cachedVideoAspectRatio ??
          cachedVideoMeta?.aspectRatio ??
          (videoThumbState?.uri === videoUri ? videoThumbState.aspectRatio : null) ??
          4 / 5;

        return (
          <Pressable
            accessibilityLabel="Open video viewer"
            accessibilityRole="button"
            onPress={handleOpenMedia}
            style={({ pressed }) => (pressed ? styles.mediaPressed : undefined)}
          >
            <View
              style={[
                styles.mediaBox,
                mediaSurfaceStyle,
                { aspectRatio: boxAspectRatio },
              ]}
            >
              {posterUri ? (
                <Image
                  source={{ uri: posterUri }}
                  style={styles.mediaFill}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  transition={0}
                  recyclingKey={`${item.id}:poster`}
                />
              ) : resolvedThumb ? (
                <Image
                  source={resolvedThumb}
                  style={styles.mediaFill}
                  contentFit="contain"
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
              <View pointerEvents="none" style={styles.inactivePlayBadge}>
                <SymbolView
                  name={{
                    ios: "play.fill",
                    android: "play_arrow",
                    web: "play_arrow",
                  }}
                  size={24}
                  tintColor="#FFFFFF"
                />
              </View>
            </View>
          </Pressable>
        );
      })()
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
      mediaContent = (
        <Pressable
          accessibilityLabel="Open image viewer"
          accessibilityRole="button"
          onPress={handleOpenMedia}
          style={({ pressed }) => (pressed ? styles.mediaPressed : undefined)}
        >
          <View style={imageBoxStyle}>
            <ManagedRemoteImage
              cacheKey={imageKey}
              url={remoteImageUrl}
              scope="status"
              expiresAt={
                Number.isFinite(imageExpiresAt) ? imageExpiresAt : null
              }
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
          style={({ pressed }) => (pressed ? styles.mediaPressed : undefined)}
        >
          <View style={imageBoxStyle}>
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
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 10,
    overflow: "hidden",
    width: "100%",
  },
  audioMediaBox: {
    marginTop: 6,
    width: "100%",
  },
  videoMediaBox: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 10,
    overflow: "hidden",
    width: "100%",
  },
  videoFill: {
    width: "100%",
  },
  muteButton: {
    backgroundColor: "rgba(15, 23, 42, 0.72)",
    borderRadius: 999,
    bottom: 10,
    padding: 7,
    position: "absolute",
    right: 10,
  },
  mutePressed: {
    opacity: 0.75,
  },
  mediaPressed: {
    opacity: 0.92,
  },
  mediaFill: {
    flex: 1,
    height: "100%",
    width: "100%",
  },
  hiddenBeforeMeasure: {
    opacity: 0,
  },
  videoPlaceholder: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
  },
  inactivePlayBadge: {
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.68)",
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
});
