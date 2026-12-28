import { Image, type ImageSource } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useVideoPlayer, VideoView } from "expo-video";
import type { VideoPlayer, VideoThumbnail } from "expo-video";
import { useEvent, useEventListener } from "expo";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

import { useTheme } from "@/hooks/use-theme";
import { Colors } from "@/constants/theme";
import {
  POSTER_FADE_DURATION_MS,
  resolveEffectiveMute,
  resolveStableAspectRatio,
  shouldPlayVideo,
  shouldShowPosterOverlay,
  shouldShowVideoLoadingOverlay,
} from "@/components/shared/video/video-transition-state";
import {
  canAttemptMediaLoad,
  clearMediaLoadFailure,
  isWorkerMediaUrlExpired,
  logMediaRequestDiag,
  recordMediaLoadFailure,
  resolveSessionStableMediaUri,
  resolveStableRemoteMediaUri,
} from "@/services/media/status-media-urls";

type StatusVideoPlayerProps = {
  uri: string;
  style?: StyleProp<ViewStyle>;
  loop?: boolean;
  muted?: boolean;
  /** Allow playback at all. Defaults to true. */
  autoplay?: boolean;
  /**
   * Whether this video is the currently visible/active one. Playback only
   * runs while active (and autoplay is on); defaults to true for previews.
   */
  isActive?: boolean;
  /** How the video fills its container. Defaults to 'contain'. */
  contentFit?: "contain" | "cover" | "fill";
  /**
   * Maximum seconds of media to buffer ahead of the playhead, applied in
   * every state (active playback and inactive preload alike). Defaults to
   * 60 (feed clips). A smaller value keeps both the current and next video
   * within a tighter forward buffer; the active video's buffer is
   * NOT raised after playback starts.
   */
  forwardBufferSeconds?: number;
  /**
   * Called when an already-playing video stalls (enters buffering after
   * playback has started at least once). Initial-load buffering is not
   * reported. Callers use this to pause next-video preloading on poor
   * networks.
   */
  onPlaybackStall?: () => void;
  /**
   * Size this player by the video's actual aspect ratio (from sourceLoad)
   * at full container width instead of the caller's fixed box. Defaults
   * to false (previews keep their fixed box).
   */
  dynamicAspectRatio?: boolean;
  /** Optional known aspect ratio fallback before sourceLoad resolves. */
  initialAspectRatio?: number | null;
  /** Optional callback fired once the video's natural aspect ratio resolves. */
  onAspectRatioResolved?: (aspectRatio: number) => void;
  /** Optional identifier for dev-only playback timing diagnostics. */
  videoId?: string;
  /** Optional poster/thumbnail displayed until the first video frame renders. */
  posterSource?: ImageSource | VideoThumbnail | null;
  /** Optional recyclingKey for the poster image. */
  posterRecyclingKey?: string;
  /** Optional callback fired when VideoView renders its first video frame. */
  onFirstFrameRender?: () => void;
  /** Optional callback fired when the player resets source before a new first frame renders. */
  onFirstFrameReset?: () => void;
  /** Optional callback fired when a URI-based poster image fails to load. */
  onPosterError?: (uri: string) => void;
  /**
   * Optional callback for local video previews to capture a VideoThumbnail
   * from this player's existing VideoPlayer instance (no throwaway ExoPlayer,
   * no remote HTTP request).
   */
  onLocalThumbnailCaptured?: (thumbnail: VideoThumbnail, uri: string) => void;
  /** Optional callback when local thumbnail capture fails or produces no frame. */
  onLocalThumbnailFailed?: (uri: string) => void;
  /** Optional callback fired when the video surface is tapped. */
  onPress?: () => void;
  /** Optional callback fired when a Worker media token is expired or returns 401/403. */
  onAuthOrExpired?: (uri: string) => void;
  /** Optional callback fired when the player enters a terminal error state. */
  onError?: (uri: string, message?: string) => void;
  /** Optional callback fired once the expo-video `VideoPlayer` instance is created. */
  onPlayerReady?: (player: VideoPlayer) => void;
};

const CONTROLLER_HIDE_DELAY_MS = 3000;
const SKIP_SECONDS = 10;
let nextPlayerInstanceSeq = 0;

function formatTime(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 0;
  const floored = Math.floor(safe);
  const minutes = Math.floor(floored / 60);
  const seconds = floored % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Timeline seekbar with its own timeUpdate subscription, so periodic
 * timeline renders stay inside this small subtree instead of re-rendering
 * the whole player (VideoView + overlay) several times per second. It is
 * only mounted while the controller overlay is visible.
 */
export function VideoSeekBar({
  player,
  positionRevision,
  onSeek,
  onScrubStart,
  onScrubEnd,
}: {
  player: VideoPlayer;
  /** Bump to force a position read after seeks made while paused. */
  positionRevision: number;
  onSeek: (targetSeconds: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
}) {
  useEvent(player, "timeUpdate", {
    currentTime: player.currentTime,
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
    bufferedPosition: player.bufferedPosition,
  });

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const [trackWidth, setTrackWidth] = useState(0);

  const duration =
    Number.isFinite(player.duration) && player.duration > 0
      ? player.duration
      : 0;
  const displayTime = isScrubbing ? scrubValue : player.currentTime;
  const progressPercent =
    duration > 0
      ? Math.min(100, Math.max(0, (displayTime / duration) * 100))
      : 0;

  const positionFromX = (locationX: number) => {
    if (trackWidth <= 0 || duration <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, locationX / trackWidth));
    return ratio * duration;
  };

  // Draggable seekbar. Claiming the responder here also keeps these
  // touches from reaching the video tap-to-toggle layer underneath.
  const seekResponder = useMemo(
    () =>
      // PanResponder config needs the latest closures; the responder
      // instance itself is memoized below.
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          onScrubStart();
          setIsScrubbing(true);
          setScrubValue(positionFromX(evt.nativeEvent.locationX));
        },
        onPanResponderMove: (evt) => {
          setScrubValue(positionFromX(evt.nativeEvent.locationX));
        },
        onPanResponderRelease: () => {
          setIsScrubbing(false);
          onSeek(scrubValue);
          onScrubEnd();
        },
        onPanResponderTerminate: () => {
          setIsScrubbing(false);
          onSeek(scrubValue);
          onScrubEnd();
        },
      }),
    // positionFromX is redefined per render from duration/trackWidth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [duration, trackWidth, scrubValue, onSeek, onScrubStart, onScrubEnd]
  );

  const theme = useTheme();
  return (
    <View key={positionRevision} style={styles.bottomBar}>
      <Text style={styles.timeText}>{formatTime(displayTime)}</Text>
      <View
        style={styles.seekTrack}
        onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
        {...seekResponder.panHandlers}>
        <View style={styles.seekTrackBackground} />
        <View
          style={[
            styles.seekFill,
            { backgroundColor: theme.primary, width: `${progressPercent}%` as never },
          ]}
        />
        <View
          style={[
            styles.seekThumb,
            { left: `${progressPercent}%` as never },
          ]}
        />
      </View>
      <Text style={styles.timeText}>{formatTime(duration)}</Text>
    </View>
  );
}

function nowTimestampMs(): number {
  if (
    typeof globalThis !== "undefined" &&
    typeof globalThis.performance?.now === "function"
  ) {
    return globalThis.performance.now();
  }
  return Date.now();
}

function logVideoTiming(videoId: string | undefined, event: string) {
  if (__DEV__) {
    console.log(
      `[StatusVideoPlayer][${videoId ?? "unknown"}] ${event} @ ${nowTimestampMs().toFixed(1)}ms`
    );
  }
}

export const StatusVideoPlayer = memo(function StatusVideoPlayer({
  uri,
  style,
  loop = true,
  muted = false,
  autoplay = true,
  isActive = true,
  contentFit = "contain",
  forwardBufferSeconds = 60,
  dynamicAspectRatio = false,
  initialAspectRatio = null,
  onAspectRatioResolved,
  videoId,
  posterSource = null,
  posterRecyclingKey,
  onFirstFrameRender,
  onFirstFrameReset,
  onPosterError,
  onLocalThumbnailCaptured,
  onLocalThumbnailFailed,
  onPlaybackStall,
  onPress,
  onAuthOrExpired,
  onError,
  onPlayerReady,
}: StatusVideoPlayerProps) {
  const theme = useTheme();
  const effectiveMuted = resolveEffectiveMute(muted, isActive);
  const [instanceId] = useState(() => {
    nextPlayerInstanceSeq += 1;
    return `svp-${nextPlayerInstanceSeq}`;
  });
  const stableIncomingUri = resolveSessionStableMediaUri(uri) ?? uri;
  const [pinnedUri, setPinnedUri] = useState<string>(stableIncomingUri);
  const activeUri =
    resolveStableRemoteMediaUri(pinnedUri, stableIncomingUri) ??
    stableIncomingUri;
  if (activeUri !== pinnedUri) {
    setPinnedUri(activeUri);
  }
  const isExpiredToken = isWorkerMediaUrlExpired(activeUri);
  const isBlocked = !activeUri || !canAttemptMediaLoad(activeUri);
  const [hasTerminalError, setHasTerminalError] = useState(false);
  const [initialCreatedAtMs] = useState(() => nowTimestampMs());
  const loadStartAtMsRef = useRef<number>(initialCreatedAtMs);
  const readyAtMsRef = useRef<number | null>(null);
  const firstFrameAtMsRef = useRef<number | null>(null);
  const prevTrackedUriRef = useRef<string>(activeUri);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reportedExpiredUriRef = useRef<string | null>(null);
  const failedUriRef = useRef<string | null>(null);
  const loggedSourceRef = useRef<string | null>(null);
  const capturedThumbUriRef = useRef<string | null>(null);
  const [posterOpacity] = useState(() => new Animated.Value(1));
  const [posterFadeDoneUri, setPosterFadeDoneUri] = useState<string | null>(null);

  const playerSource = useMemo(() => {
    if (isBlocked || hasTerminalError) return null;
    if (/^https?:\/\//i.test(activeUri)) {
      return { uri: activeUri, useCaching: true };
    }
    return activeUri;
  }, [activeUri, hasTerminalError, isBlocked]);

  const player = useVideoPlayer(playerSource, (instance) => {
    logVideoTiming(videoId, "player_created_and_source_assigned");
    if (playerSource && /^https?:\/\//i.test(activeUri)) {
      loggedSourceRef.current = activeUri;
      logMediaRequestDiag({
        component: "StatusVideoPlayer:exo",
        url: activeUri,
        requestType: "GET+Range",
        reason: isActive ? "mount_active" : "mount_inactive",
        statusId: videoId,
        instanceId,
        playbackState: shouldPlayVideo(isActive, autoplay)
          ? "active_autoplay"
          : isActive
            ? "active_paused"
            : "inactive",
      });
    }
    instance.loop = loop;
    instance.muted = effectiveMuted;
    instance.timeUpdateEventInterval = 0.25;
    // Start playback as soon as 1s is buffered for fast first-frame
    // startup while continuing to buffer up to forwardBufferSeconds ahead.
    instance.bufferOptions = {
      preferredForwardBufferDuration: forwardBufferSeconds,
      minBufferForPlayback: 1,
      waitsToMinimizeStalling: true,
    };
    if (playerSource && shouldPlayVideo(isActive, autoplay)) {
      logVideoTiming(videoId, "playback_started_initial");
      instance.play();
    }
    onPlayerReady?.(instance);
  });

  const statusEvent = useEvent(player, "statusChange", {
    status: player.status,
  });
  const playingEvent = useEvent(player, "playingChange", {
    isPlaying: player.playing,
  });
  const isPlaying = playingEvent?.isPlaying ?? player.playing;
  const playerStatusValue = statusEvent?.status ?? player.status;
  const latestPlaybackStateRef = useRef<string>("init");
  useEffect(() => {
    latestPlaybackStateRef.current = `status=${playerStatusValue},playing=${isPlaying},active=${isActive}`;
  }, [playerStatusValue, isPlaying, isActive]);
  const [isUserPaused, setIsUserPaused] = useState(
    () => !(autoplay && isActive)
  );
  const [hasEnded, setHasEnded] = useState(false);
  const [hasRenderedFirstFrame, setHasRenderedFirstFrame] = useState(false);
  const [prevUri, setPrevUri] = useState(activeUri);
  if (activeUri !== prevUri) {
    setPrevUri(activeUri);
    setHasRenderedFirstFrame(false);
    setHasTerminalError(false);
    logVideoTiming(videoId, "source_assigned");
  }
  useEffect(() => {
    if (prevTrackedUriRef.current !== activeUri) {
      prevTrackedUriRef.current = activeUri;
      loadStartAtMsRef.current = nowTimestampMs();
      readyAtMsRef.current = null;
      firstFrameAtMsRef.current = null;
      onFirstFrameReset?.();
    }
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    failedUriRef.current = null;
    if (activeUri && isExpiredToken && reportedExpiredUriRef.current !== activeUri) {
      reportedExpiredUriRef.current = activeUri;
      onAuthOrExpired?.(activeUri);
    } else if (
      playerSource &&
      /^https?:\/\//i.test(activeUri) &&
      loggedSourceRef.current !== activeUri
    ) {
      loggedSourceRef.current = activeUri;
      logMediaRequestDiag({
        component: "StatusVideoPlayer:exo",
        url: activeUri,
        requestType: "GET+Range",
        reason: "source_replaced",
        statusId: videoId,
        instanceId,
        playbackState: latestPlaybackStateRef.current,
      });
    }
    return () => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [activeUri, instanceId, isExpiredToken, onAuthOrExpired, onFirstFrameReset, playerSource, videoId]);

  useEffect(() => {
    const mountUrl = activeUri;
    return () => {
      logMediaRequestDiag({
        component: "StatusVideoPlayer:lifecycle",
        url: mountUrl,
        requestType: "GET+Range",
        reason: "unmount",
        statusId: videoId,
        instanceId,
        playbackState: latestPlaybackStateRef.current,
      });
    };
    // Intentionally log component unmount once per StatusVideoPlayer instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const playbackRequested = autoplay && isActive;
  const [prevPlaybackRequested, setPrevPlaybackRequested] =
    useState(playbackRequested);
  if (playbackRequested !== prevPlaybackRequested) {
    setPrevPlaybackRequested(playbackRequested);
    setIsUserPaused(!playbackRequested);
    if (playbackRequested) {
      logVideoTiming(videoId, "video_selected");
    }
  }
  useEffect(() => {
    if (player.status === "readyToPlay" && readyAtMsRef.current === null) {
      const readyAt = nowTimestampMs();
      readyAtMsRef.current = readyAt;
      const createToReadyMs = Math.round(readyAt - loadStartAtMsRef.current);
      logVideoTiming(
        videoId,
        `player_ready_early createToReadyMs=${createToReadyMs}ms`
      );
    }
  }, [player, activeUri, videoId]);

  useEffect(() => {
    if (
      !onLocalThumbnailCaptured ||
      Platform.OS === "web" ||
      !playerSource ||
      !activeUri ||
      /^https?:\/\//i.test(activeUri) ||
      capturedThumbUriRef.current === activeUri
    ) {
      return;
    }
    capturedThumbUriRef.current = activeUri;
    let active = true;
    const captureFromPlayer = async () => {
      let lastErr: unknown = null;
      for (const timeSec of [0, 0.5]) {
        if (!active) return;
        try {
          const thumbs = await player.generateThumbnailsAsync([timeSec]);
          const first = thumbs[0] ?? null;
          if (first) {
            if (active) {
              onLocalThumbnailCaptured(first, activeUri);
            } else {
              try {
                first.release();
              } catch {
                // Ignore native cleanup
              }
            }
            return;
          }
        } catch (err) {
          lastErr = err;
        }
      }
      if (active) {
        console.warn("[StatusVideoPlayer] local thumbnail extraction failed:", lastErr ?? "no frame returned");
        onLocalThumbnailFailed?.(activeUri);
      }
    };
    void captureFromPlayer();
    return () => {
      active = false;
    };
  }, [
    activeUri,
    onLocalThumbnailCaptured,
    onLocalThumbnailFailed,
    player,
    playerSource,
  ]);

  useEventListener(player, "playToEnd", () => {
    if (!loop) setHasEnded(true);
  });
  useEventListener(player, "sourceChange", () => {
    setHasEnded(false);
    setHasRenderedFirstFrame(false);
    readyAtMsRef.current = null;
    firstFrameAtMsRef.current = null;
    posterOpacity.stopAnimation();
    posterOpacity.setValue(1);
    setPosterFadeDoneUri(null);
    onFirstFrameReset?.();
    logVideoTiming(videoId, "source_changed");
  });
  useEventListener(player, "statusChange", ({ status, error }) => {
    if (status === "readyToPlay") {
      clearMediaLoadFailure(activeUri);
      setHasTerminalError(false);
      if (readyAtMsRef.current === null) {
        const readyAt = nowTimestampMs();
        readyAtMsRef.current = readyAt;
        const createToReadyMs = Math.round(readyAt - loadStartAtMsRef.current);
        logVideoTiming(
          videoId,
          `player_ready createToReadyMs=${createToReadyMs}ms`
        );
      }
    } else if (status === "loading") {
      logVideoTiming(videoId, "buffering_started");
    } else if (status === "error") {
      if (!activeUri || !playerSource) return;
      // Avoid handling repeated error events for the exact same failed source instance.
      if (failedUriRef.current === activeUri && hasTerminalError) return;
      try {
        player.pause();
      } catch {
        // Ignore native teardown error
      }
      const decision = recordMediaLoadFailure(activeUri, error?.message ?? "playback error");
      if (decision.kind === "auth_expired") {
        failedUriRef.current = activeUri;
        setHasTerminalError(true);
        onAuthOrExpired?.(activeUri);
        onError?.(activeUri, error?.message);
        return;
      }
      if (decision.shouldRetry && decision.retryDelayMs !== null && isActive) {
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          if (!canAttemptMediaLoad(activeUri)) {
            setHasTerminalError(true);
            return;
          }
          logMediaRequestDiag({
            component: "StatusVideoPlayer:exo",
            url: activeUri,
            requestType: "GET+Range",
            reason: "transient_retry",
            statusId: videoId,
            instanceId,
          });
          void player.replaceAsync(playerSource).catch(() => {
            setHasTerminalError(true);
          });
        }, decision.retryDelayMs);
        return;
      }
      failedUriRef.current = activeUri;
      setHasTerminalError(true);
      onError?.(activeUri, error?.message);
    }
  });
  useEventListener(player, "playingChange", ({ isPlaying: nextPlaying }) => {
    logVideoTiming(
      videoId,
      nextPlaying ? "playback_started" : "buffering_or_playback_stopped"
    );
  });
  const playerStatus = statusEvent?.status ?? player.status;
  const hasFinished = !loop && hasEnded;
  // expo-video reports buffering through the typed statusChange event:
  // Android maps STATE_BUFFERING to "loading" and iOS maps buffer-empty /
  // waiting-to-play states to "loading". `playing` is false while
  // buffering, so intent is tracked separately via isUserPaused instead.
  const isBuffering =
    playerStatus === "loading" &&
    isActive &&
    !isUserPaused &&
    !hasFinished &&
    !isPlaying;
  const showLoadingOverlay = shouldShowVideoLoadingOverlay({
    hasPlayerSource: Boolean(playerSource),
    isActive,
    isUserPaused,
    hasFinished,
    hasRenderedFirstFrame,
    playerStatus,
  });
  const sourceLoadEvent = useEvent(player, "sourceLoad", {
    videoSource: activeUri,
    duration: player.duration,
    availableVideoTracks: [],
    availableSubtitleTracks: [],
    availableAudioTracks: [],
  });
  const videoTrack = sourceLoadEvent?.availableVideoTracks?.[0];
  const naturalAspectRatio =
    videoTrack && videoTrack.size.width > 0 && videoTrack.size.height > 0
      ? videoTrack.size.width / videoTrack.size.height
      : null;
  useEffect(() => {
    if (naturalAspectRatio && naturalAspectRatio > 0) {
      onAspectRatioResolved?.(naturalAspectRatio);
    }
  }, [naturalAspectRatio, onAspectRatioResolved]);
  const wrapperAspectStyle = dynamicAspectRatio
    ? {
        aspectRatio: resolveStableAspectRatio(
          naturalAspectRatio,
          initialAspectRatio
        ),
        width: "100%" as const,
      }
    : undefined;

  const [controlsVisible, setControlsVisible] = useState(false);
  const [positionRevision, setPositionRevision] = useState(0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
      hideTimerRef.current = null;
    }, CONTROLLER_HIDE_DELAY_MS);
  }, [clearHideTimer]);

  useEffect(() => () => clearHideTimer(), [clearHideTimer]);

  const handleVideoTap = useCallback(() => {
    if (onPress) {
      onPress();
      return;
    }
    if (controlsVisible) {
      clearHideTimer();
      setControlsVisible(false);
    } else {
      setControlsVisible(true);
      scheduleHide();
    }
  }, [controlsVisible, clearHideTimer, scheduleHide, onPress]);

  const handleTogglePlayPause = useCallback(() => {
    if (player.playing) {
      setIsUserPaused(true);
      player.pause();
    } else {
      if (!isActive) {
        // The feed allows multiple videos to be partially visible, but only
        // the active one may play. A non-active video must not start from
        // its own controls and play alongside (over) the active video.
        setControlsVisible(true);
        scheduleHide();
        return;
      }
      setIsUserPaused(false);
      setHasEnded(false);
      // If ended (loop off): play() alone is a no-op at the end, so
      // rewind to 0 first to replay from the start.
      const totalDuration = player.duration;
      if (
        Number.isFinite(totalDuration) &&
        totalDuration > 0 &&
        player.currentTime >= totalDuration - 0.1
      ) {
        // eslint-disable-next-line react-hooks/immutability
        player.currentTime = 0;
        setPositionRevision((r) => r + 1);
      }
      player.play();
    }
    // Keep the controller up and restart the inactivity timer.
    setControlsVisible(true);
    scheduleHide();
  }, [player, scheduleHide, isActive]);

  const seekTo = useCallback(
    (targetSeconds: number) => {
      const total = player.duration;
      const clamped = Math.min(
        Math.max(targetSeconds, 0),
        Number.isFinite(total) && total > 0 ? total : targetSeconds
      );
      // Setting currentTime seeks (expo-video API). Players are mutable
      // shared objects, so this must be assigned imperatively.
      // eslint-disable-next-line react-hooks/immutability
      player.currentTime = clamped;
      setHasEnded(false);
      setPositionRevision((r) => r + 1);
    },
    [player]
  );

  const handleSkip = useCallback(
    (deltaSeconds: number) => {
      player.seekBy(deltaSeconds);
      setHasEnded(false);
      setPositionRevision((r) => r + 1);
      setControlsVisible(true);
      scheduleHide();
    },
    [player, scheduleHide]
  );

  // Apply mute/unmute immediately without recreating the player.
  // expo-video players are mutable shared objects, so `muted` must be set
  // imperatively on the instance.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability
    player.muted = effectiveMuted;
  }, [player, effectiveMuted]);

  // Report mid-playback stalls only (buffering entered after playback
  // started at least once); initial-load buffering is normal startup,
  // not a poor-network signal.
  const hasPlayedRef = useRef(false);
  useEffect(() => {
    if (isPlaying) hasPlayedRef.current = true;
  }, [isPlaying]);

  const wasBufferingRef = useRef(false);
  useEffect(() => {
    if (isBuffering && !wasBufferingRef.current && hasPlayedRef.current) {
      onPlaybackStall?.();
    }
    wasBufferingRef.current = isBuffering;
  }, [isBuffering, onPlaybackStall]);

  // Play only while active; pause when scrolled away or app backgrounds
  // (the feed drives `isActive` from viewability + AppState).
  useEffect(() => {
    if (!playerSource) {
      try {
        player.pause();
      } catch {
        // Ignore
      }
      return;
    }
    if (shouldPlayVideo(isActive, autoplay)) {
      player.play();
    } else {
      player.pause();
    }
  }, [player, playerSource, isActive, autoplay]);

  const handleFirstFrameRender = useCallback(() => {
    if (firstFrameAtMsRef.current === null) {
      const firstFrameAt = nowTimestampMs();
      firstFrameAtMsRef.current = firstFrameAt;
      if (readyAtMsRef.current === null && player.status === "readyToPlay") {
        readyAtMsRef.current = firstFrameAt;
      }
      const readyToFirstFrameMs =
        readyAtMsRef.current !== null
          ? Math.round(firstFrameAt - readyAtMsRef.current)
          : null;
      const createToFirstFrameMs = Math.round(
        firstFrameAt - loadStartAtMsRef.current
      );
      logVideoTiming(
        videoId,
        `first_frame_rendered readyToFirstFrameMs=${readyToFirstFrameMs ?? "n/a"}ms createToFirstFrameMs=${createToFirstFrameMs}ms`
      );
    }
    setHasRenderedFirstFrame(true);
    posterOpacity.stopAnimation();
    Animated.timing(posterOpacity, {
      toValue: 0,
      duration: POSTER_FADE_DURATION_MS,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setPosterFadeDoneUri(activeUri);
      }
    });
    onFirstFrameRender?.();
  }, [activeUri, onFirstFrameRender, player, posterOpacity, videoId]);

  if (hasTerminalError || statusEvent.status === "error" || isBlocked) {
    return (
      <View
        style={[
          style,
          styles.errorBox,
          { backgroundColor: theme.card },
          wrapperAspectStyle,
        ]}>
        <SymbolView
          name={{
            ios: "exclamationmark.triangle",
            android: "warning",
            web: "warning",
          }}
          size={28}
          tintColor={theme.text}
        />
        <Text style={[styles.errorText, { color: theme.text }]}>
          Video unavailable
        </Text>
      </View>
    );
  }

  return (
    <View style={[style, styles.container, wrapperAspectStyle]}>
      <VideoView
        player={player}
        style={styles.fill}
        contentFit={contentFit}
        nativeControls={false}
        surfaceType="textureView"
        onFirstFrameRender={handleFirstFrameRender}
      />
      {posterSource &&
      playerStatus !== "error" &&
      (shouldShowPosterOverlay({
        hasRenderedFirstFrame,
        hasPosterSource: Boolean(posterSource),
        playerStatus,
      }) ||
        posterFadeDoneUri !== activeUri) ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { opacity: posterOpacity },
          ]}
        >
          <Image
            source={posterSource}
            style={styles.fill}
            contentFit={contentFit}
            cachePolicy={
              typeof posterSource === "object" &&
              typeof (posterSource as ImageSource).uri === "string"
                ? "memory-disk"
                : undefined
            }
            transition={0}
            recyclingKey={posterRecyclingKey}
            onError={
              onPosterError &&
              typeof posterSource === "object" &&
              typeof (posterSource as ImageSource).uri === "string"
                ? () => onPosterError((posterSource as ImageSource).uri!)
                : undefined
            }
          />
        </Animated.View>
      ) : null}
      {/* Tap layer: toggles the custom controller. Sibling overlays rendered
          later (e.g. the feed's mute button) stay on top and unaffected. */}
      <Pressable
        accessibilityLabel={controlsVisible ? "Hide controls" : "Show controls"}
        style={StyleSheet.absoluteFill}
        onPress={handleVideoTap}
      />
      {showLoadingOverlay ? (
        <View pointerEvents="none" style={styles.bufferingOverlay}>
          <View style={styles.bufferingIndicator}>
            <ActivityIndicator color={Colors.light.onMedia} size="large" />
          </View>
        </View>
      ) : null}
      {controlsVisible ? (
        <View style={styles.controlsOverlay} pointerEvents="box-none">
          <View style={styles.centerControls}>
            <Pressable
              accessibilityLabel={`Back ${SKIP_SECONDS} seconds`}
              accessibilityRole="button"
              onPress={() => handleSkip(-SKIP_SECONDS)}
              style={styles.skipButton}>
              <SymbolView
                name={{
                  ios: "gobackward.10",
                  android: "replay_10",
                  web: "replay_10",
                }}
                size={26}
                tintColor={Colors.light.onMedia}
              />
            </Pressable>
            <Pressable
              accessibilityLabel={isPlaying ? "Pause" : "Play"}
              accessibilityRole="button"
              onPress={handleTogglePlayPause}
              style={styles.playPauseButton}>
              <SymbolView
                name={
                  isPlaying
                    ? { ios: "pause.fill", android: "pause", web: "pause" }
                    : {
                        ios: "play.fill",
                        android: "play_arrow",
                        web: "play_arrow",
                      }
                }
                size={30}
                tintColor={Colors.light.onMedia}
              />
            </Pressable>
            <Pressable
              accessibilityLabel={`Forward ${SKIP_SECONDS} seconds`}
              accessibilityRole="button"
              onPress={() => handleSkip(SKIP_SECONDS)}
              style={styles.skipButton}>
              <SymbolView
                name={{
                  ios: "goforward.10",
                  android: "forward_10",
                  web: "forward_10",
                }}
                size={26}
                tintColor={Colors.light.onMedia}
              />
            </Pressable>
          </View>

          <VideoSeekBar
            player={player}
            positionRevision={positionRevision}
            onSeek={seekTo}
            onScrubStart={clearHideTimer}
            onScrubEnd={scheduleHide}
          />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    overflow: "hidden",
    position: "relative",
  },
  fill: {
    flex: 1,
    height: "100%",
    width: "100%",
  },
  bufferingOverlay: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  bufferingIndicator: {
    alignItems: "center",
    backgroundColor: Colors.light.backdropLight,
    borderRadius: 999,
    height: 56,
    justifyContent: "center",
    width: 56,
  },
  controlsOverlay: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  centerControls: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 22,
    justifyContent: "center",
  },
  playPauseButton: {
    alignItems: "center",
    backgroundColor: Colors.light.mediaOverlayBg,
    borderRadius: 999,
    height: 64,
    justifyContent: "center",
    width: 64,
  },
  skipButton: {
    alignItems: "center",
    backgroundColor: Colors.light.mediaOverlayBg,
    borderRadius: 999,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  bottomBar: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    paddingBottom: 10,
    paddingHorizontal: 12,
  },
  timeText: {
    color: Colors.light.onMedia,
    fontSize: 11,
    fontVariant: ["tabular-nums"],
    fontWeight: "600",
    minWidth: 36,
    textAlign: "center",
  },
  seekTrack: {
    flex: 1,
    height: 24,
    justifyContent: "center",
  },
  seekTrackBackground: {
    backgroundColor: Colors.light.mediaTrackBg,
    borderRadius: 999,
    height: 4,
    left: 0,
    position: "absolute",
    right: 0,
  },
  seekFill: {
    borderRadius: 999,
    height: 4,
    left: 0,
    position: "absolute",
  },
  seekThumb: {
    backgroundColor: Colors.light.onMedia,
    borderRadius: 999,
    height: 12,
    marginLeft: -6,
    position: "absolute",
    width: 12,
  },
  errorBox: {
    alignItems: "center",
    gap: 8,
    justifyContent: "center",
  },
  errorText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
