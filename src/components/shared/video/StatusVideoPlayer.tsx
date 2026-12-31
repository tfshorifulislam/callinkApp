import { Image, type ImageSource } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useVideoPlayer, VideoView } from "expo-video";
import type { VideoPlayer, VideoThumbnail } from "expo-video";
import { useEvent, useEventListener } from "expo";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useTheme } from "@/hooks/use-theme";
import { Colors, withAlpha } from "@/constants/theme";
import { voiceCommentAudioCoordinator } from "@/services/chat/audio-lifecycle";
import {
  isPlayableVideoUri,
  POSTER_FADE_DURATION_MS,
  resolveEffectiveMute,
  resolveStableAspectRatio,
  shouldPlayVideo,
  shouldShowPosterOverlay,
  shouldShowVideoLoadingOverlay,
} from "@/components/shared/video/video-transition-state";
import {
  clearSavedVideoPosition,
  getSavedVideoPosition,
  resolveVideoPositionKey,
  saveVideoPosition,
} from "@/components/shared/video/video-position-cache";
import {
  canAttemptMediaLoad,
  clearMediaLoadFailure,
  isWorkerMediaUrlExpired,
  logMediaRequestDiag,
  recordMediaLoadFailure,
  resolveMountedPlayerUri,
  resolveSessionStableMediaUri,
} from "@/services/media/status-media-urls";

function setSafePlayerCurrentTime(player: VideoPlayer, seconds: number): void {
  player.currentTime = seconds;
}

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
  /** Optional callback fired once the expo-video `VideoPlayer` instance is ready (or null on unmount/error). */
  onPlayerReady?: (player: VideoPlayer | null) => void;
  /**
   * Minimal TikTok/Reels-style interaction: tap directly toggles play/pause
   * with a subtle centered indicator, and hides the built-in skip/seekbar
   * overlay so a single external seekbar can live at the screen bottom.
   */
  minimalPlayPause?: boolean;
  /** Optional callback fired when user tap toggles playback in minimalPlayPause mode. */
  onPlaybackStateChange?: (isPlaying: boolean) => void;
};

const CONTROLLER_HIDE_DELAY_MS = 3000;
const SKIP_SECONDS = 10;
let nextPlayerInstanceSeq = 0;

function readSafePlayerNumber(getter: () => number): number {
  try {
    const val = getter();
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

function readSafePlayerPlaying(player: VideoPlayer): boolean {
  try {
    return Boolean(player.playing);
  } catch {
    return false;
  }
}

function readSafePlayerStatus(player: VideoPlayer): VideoPlayer["status"] {
  try {
    return player.status;
  } catch {
    return "error";
  }
}

function formatSeekTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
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
  variant = "default",
}: {
  player: VideoPlayer;
  /** Bump to force a position read after seeks made while paused. */
  positionRevision: number;
  onSeek: (targetSeconds: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  variant?: "default" | "reels";
}) {
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const [pendingSeekTime, setPendingSeekTime] = useState<number | null>(null);
  const seekTrackRef = useRef<ComponentRef<typeof View> | null>(null);
  const trackWidthRef = useRef(0);
  const trackPageXRef = useRef(0);
  const scrubValueRef = useRef(0);

  const timeUpdateEvent = useEvent(player, "timeUpdate", {
    currentTime: readSafePlayerNumber(() => player.currentTime),
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
    bufferedPosition: readSafePlayerNumber(() => player.bufferedPosition),
  });

  // Read positionRevision so parent seek bumps trigger a fresh read without remounting.
  void positionRevision;

  const duration = readSafePlayerNumber(() => player.duration);
  const eventTime = timeUpdateEvent?.currentTime;
  const currentTime =
    typeof eventTime === "number" && Number.isFinite(eventTime) && eventTime >= 0
      ? eventTime
      : readSafePlayerNumber(() => player.currentTime);

  const effectivePending =
    pendingSeekTime !== null && Math.abs(currentTime - pendingSeekTime) < 0.6
      ? null
      : pendingSeekTime;
  const displayTime = isScrubbing
    ? scrubValue
    : (effectivePending ?? currentTime);
  const progressPercent =
    duration > 0
      ? Math.min(100, Math.max(0, (displayTime / duration) * 100))
      : 0;

  const measureTrack = useCallback(() => {
    seekTrackRef.current?.measureInWindow((x: number, _y: number, width: number) => {
      if (Number.isFinite(x)) trackPageXRef.current = x;
      if (Number.isFinite(width) && width > 0) trackWidthRef.current = width;
    });
  }, []);

  const computeTimeFromEvent = useCallback(
    (evt: GestureResponderEvent) => {
      const width = trackWidthRef.current;
      if (width <= 0 || duration <= 0) return 0;
      const { pageX, locationX } = evt.nativeEvent;
      const relativeX =
        Number.isFinite(pageX) && trackPageXRef.current > 0
          ? pageX - trackPageXRef.current
          : locationX;
      const ratio = Math.min(1, Math.max(0, relativeX / width));
      return ratio * duration;
    },
    [duration]
  );

  const handleResponderGrant = useCallback(
    (evt: GestureResponderEvent) => {
      measureTrack();
      onScrubStart();
      setPendingSeekTime(null);
      const next = computeTimeFromEvent(evt);
      scrubValueRef.current = next;
      setIsScrubbing(true);
      setScrubValue(next);
    },
    [computeTimeFromEvent, measureTrack, onScrubStart]
  );

  const handleResponderMove = useCallback(
    (evt: GestureResponderEvent) => {
      const next = computeTimeFromEvent(evt);
      scrubValueRef.current = next;
      setScrubValue(next);
    },
    [computeTimeFromEvent]
  );

  const handleResponderRelease = useCallback(
    (evt: GestureResponderEvent) => {
      const target = computeTimeFromEvent(evt);
      scrubValueRef.current = target;
      setIsScrubbing(false);
      setPendingSeekTime(target);
      onSeek(target);
      onScrubEnd();
    },
    [computeTimeFromEvent, onSeek, onScrubEnd]
  );

  const handleResponderTerminate = useCallback(() => {
    const target = scrubValueRef.current;
    setIsScrubbing(false);
    setPendingSeekTime(target);
    onSeek(target);
    onScrubEnd();
  }, [onSeek, onScrubEnd]);

  const isReels = variant === "reels";
  const showThumb = !isReels || isScrubbing;

  return (
    <View style={[styles.bottomBar, isReels && styles.bottomBarReels]}>
      {isReels && isScrubbing && duration > 0 ? (
        <View style={styles.scrubTimePill} pointerEvents="none">
          <Text style={styles.scrubTimeText}>
            {formatSeekTime(displayTime)} / {formatSeekTime(duration)}
          </Text>
        </View>
      ) : null}
      <View
        ref={seekTrackRef}
        collapsable={false}
        style={[styles.seekTrack, isReels && styles.seekTrackReels]}
        onLayout={(e) => {
          trackWidthRef.current = e.nativeEvent.layout.width;
          measureTrack();
        }}
        onStartShouldSetResponder={() => true}
        onStartShouldSetResponderCapture={() => true}
        onMoveShouldSetResponder={() => true}
        onMoveShouldSetResponderCapture={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={handleResponderGrant}
        onResponderMove={handleResponderMove}
        onResponderRelease={handleResponderRelease}
        onResponderTerminate={handleResponderTerminate}>
        <View
          pointerEvents="none"
          style={[
            styles.seekTrackBackground,
            isScrubbing && styles.seekTrackScrubbed,
          ]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.seekFill,
            isScrubbing && styles.seekFillScrubbed,
            { width: `${progressPercent}%` as never },
          ]}
        />
        {showThumb ? (
          <View
            pointerEvents="none"
            style={[
              styles.seekThumb,
              isScrubbing && styles.seekThumbScrubbed,
              { left: `${progressPercent}%` as never },
            ]}
          />
        ) : null}
      </View>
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
  minimalPlayPause = false,
  onPlaybackStateChange,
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
    resolveMountedPlayerUri(pinnedUri, stableIncomingUri) ??
    stableIncomingUri;
  if (activeUri !== pinnedUri) {
    setPinnedUri(activeUri);
  }
  const isExpiredToken = isWorkerMediaUrlExpired(activeUri);
  const isBlocked =
    !activeUri || !isPlayableVideoUri(activeUri) || !canAttemptMediaLoad(activeUri);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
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

  const positionKey = useMemo(
    () => resolveVideoPositionKey(videoId, activeUri),
    [videoId, activeUri]
  );
  const positionKeyRef = useRef<string | null>(positionKey);
  const pendingRestoreTimeRef = useRef<number>(0);

  useEffect(() => {
    positionKeyRef.current = positionKey;
    pendingRestoreTimeRef.current = getSavedVideoPosition(positionKey);
  }, [positionKey]);

  const persistCurrentPosition = useCallback(
    (targetPlayer: VideoPlayer) => {
      if (pendingRestoreTimeRef.current > 0.05) return;
      const current = readSafePlayerNumber(() => targetPlayer.currentTime);
      const totalDuration = readSafePlayerNumber(() => targetPlayer.duration);
      saveVideoPosition(positionKeyRef.current, current, totalDuration);
    },
    []
  );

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
    try {
      instance.loop = loop;
      instance.muted = effectiveMuted;
      instance.timeUpdateEventInterval = 0.1;
      // Start playback as soon as 1s is buffered for fast first-frame
      // startup while continuing to buffer up to forwardBufferSeconds ahead.
      instance.bufferOptions = {
        preferredForwardBufferDuration: forwardBufferSeconds,
        minBufferForPlayback: 1,
        waitsToMinimizeStalling: true,
      };
      const savedTime = getSavedVideoPosition(positionKeyRef.current);
      pendingRestoreTimeRef.current = savedTime;
      if (playerSource && savedTime > 0.05) {
        instance.currentTime = savedTime;
      }
      if (playerSource && shouldPlayVideo(isActive, autoplay)) {
        logVideoTiming(videoId, "playback_started_initial");
        instance.play();
      }
    } catch (err) {
      if (__DEV__) {
        console.warn("[StatusVideoPlayer] initial setup failed:", err);
      }
    }
  });

  const statusEvent = useEvent(player, "statusChange", {
    status: readSafePlayerStatus(player),
  });
  const playingEvent = useEvent(player, "playingChange", {
    isPlaying: readSafePlayerPlaying(player),
  });
  const rawIsPlaying =
    playingEvent?.isPlaying ?? readSafePlayerPlaying(player);
  const isPlaying = Boolean(isActive && rawIsPlaying);
  const playerStatusValue = statusEvent?.status ?? readSafePlayerStatus(player);
  const latestPlaybackStateRef = useRef<string>("init");
  useEffect(() => {
    latestPlaybackStateRef.current = `status=${playerStatusValue},playing=${isPlaying},nativePlaying=${rawIsPlaying},active=${isActive}`;
  }, [playerStatusValue, isPlaying, rawIsPlaying, isActive]);
  const [isUserPaused, setIsUserPaused] = useState(
    () => !(autoplay && isActive)
  );
  const [recordingLocked, setRecordingLocked] = useState(() =>
    voiceCommentAudioCoordinator.isRecordingLocked()
  );
  const [pausedByRecordingLock, setPausedByRecordingLock] = useState(false);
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
    if (__DEV__) {
      console.log(
        `[VideoLifecycleDiag] StatusVideoPlayer_mount statusId=${videoId ?? "none"} reactKey=${videoId ?? "none"} instanceId=${instanceId} isActive=${isActive}`,
      );
    }
    return () => {
      try {
        persistCurrentPosition(player);
        player.muted = true;
        player.pause();
      } catch {
        // Ignore if player was already released
      }
      if (__DEV__) {
        console.log(
          `[VideoLifecycleDiag] StatusVideoPlayer_unmount statusId=${videoId ?? "none"} reactKey=${videoId ?? "none"} instanceId=${instanceId} playbackState=${latestPlaybackStateRef.current}`,
        );
      }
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
    setPausedByRecordingLock(false);
    if (playbackRequested) {
      logVideoTiming(videoId, "video_selected");
    }
  }
  useEffect(() => {
    if (readSafePlayerStatus(player) === "readyToPlay" && readyAtMsRef.current === null) {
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

  useEventListener(player, "timeUpdate", ({ currentTime }) => {
    if (
      typeof currentTime === "number" &&
      Number.isFinite(currentTime) &&
      currentTime > 0.05 &&
      pendingRestoreTimeRef.current <= 0.05
    ) {
      saveVideoPosition(
        positionKeyRef.current,
        currentTime,
        readSafePlayerNumber(() => player.duration)
      );
    }
  });
  useEventListener(player, "playToEnd", () => {
    if (!loop) {
      setHasEnded(true);
      clearSavedVideoPosition(positionKeyRef.current);
    }
  });
  useEventListener(player, "sourceChange", () => {
    setHasEnded(false);
    setHasRenderedFirstFrame(false);
    readyAtMsRef.current = null;
    firstFrameAtMsRef.current = null;
    if (posterSource) {
      posterOpacity.stopAnimation();
      posterOpacity.setValue(1);
      setPosterFadeDoneUri(null);
    }
    onFirstFrameReset?.();
    logVideoTiming(videoId, "source_changed");
  });
  useEventListener(player, "statusChange", ({ status, error }) => {
    if (status === "readyToPlay") {
      clearMediaLoadFailure(activeUri);
      setHasTerminalError(false);
      if (pendingRestoreTimeRef.current > 0.05) {
        const targetTime = pendingRestoreTimeRef.current;
        pendingRestoreTimeRef.current = 0;
        const current = readSafePlayerNumber(() => player.currentTime);
        if (Math.abs(current - targetTime) > 0.5) {
          try {
            setSafePlayerCurrentTime(player, targetTime);
          } catch {
            // Ignore if player was released
          }
        }
      }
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
          if (!isMountedRef.current || !canAttemptMediaLoad(activeUri)) {
            if (isMountedRef.current) setHasTerminalError(true);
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
          try {
            void player.replaceAsync(playerSource).catch(() => {
              if (isMountedRef.current) setHasTerminalError(true);
            });
          } catch {
            if (isMountedRef.current) setHasTerminalError(true);
          }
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
  const playerStatus = statusEvent?.status ?? readSafePlayerStatus(player);
  const isPlayerInError = hasTerminalError || playerStatus === "error" || isBlocked;

  useEffect(() => {
    if (!onPlayerReady) return;
    onPlayerReady(isPlayerInError ? null : player);
    return () => {
      onPlayerReady(null);
    };
  }, [player, isPlayerInError, onPlayerReady]);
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
  const [minimalIndicatorOpacity] = useState(() => new Animated.Value(0));
  const [minimalIndicatorScale] = useState(() => new Animated.Value(0.85));
  const [minimalIndicatorKind, setMinimalIndicatorKind] = useState<
    "play" | "pause"
  >("pause");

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

  const showMinimalIndicator = useCallback(
    (kind: "play" | "pause") => {
      setMinimalIndicatorKind(kind);
      minimalIndicatorOpacity.stopAnimation();
      minimalIndicatorScale.stopAnimation();
      minimalIndicatorOpacity.setValue(0);
      minimalIndicatorScale.setValue(0.82);

      if (kind === "pause") {
        Animated.parallel([
          Animated.timing(minimalIndicatorOpacity, {
            toValue: 1,
            duration: 140,
            useNativeDriver: true,
          }),
          Animated.spring(minimalIndicatorScale, {
            toValue: 1,
            friction: 7,
            tension: 120,
            useNativeDriver: true,
          }),
        ]).start();
      } else {
        Animated.sequence([
          Animated.parallel([
            Animated.timing(minimalIndicatorOpacity, {
              toValue: 0.92,
              duration: 100,
              useNativeDriver: true,
            }),
            Animated.spring(minimalIndicatorScale, {
              toValue: 1,
              friction: 7,
              tension: 140,
              useNativeDriver: true,
            }),
          ]),
          Animated.timing(minimalIndicatorOpacity, {
            toValue: 0,
            duration: 240,
            delay: 120,
            useNativeDriver: true,
          }),
        ]).start();
      }
    },
    [minimalIndicatorOpacity, minimalIndicatorScale]
  );

  useEffect(() => {
    if (!isActive && minimalPlayPause) {
      minimalIndicatorOpacity.stopAnimation();
      minimalIndicatorOpacity.setValue(0);
    }
  }, [isActive, minimalPlayPause, minimalIndicatorOpacity]);

  const handleTogglePlayPause = useCallback(() => {
    if (isPlayerInError) return;
    if (readSafePlayerPlaying(player)) {
      setIsUserPaused(true);
      try {
        persistCurrentPosition(player);
        player.pause();
      } catch {
        return;
      }
      if (minimalPlayPause) {
        showMinimalIndicator("pause");
        onPlaybackStateChange?.(false);
        return;
      }
    } else {
      if (!isActive || recordingLocked) {
        // The feed allows multiple videos to be partially visible, but only
        // the active one may play. A non-active video must not start from
        // its own controls and play alongside (over) the active video.
        if (!minimalPlayPause) {
          setControlsVisible(true);
          scheduleHide();
        }
        return;
      }
      setPausedByRecordingLock(false);
      setIsUserPaused(false);
      setHasEnded(false);
      // If ended (loop off): play() alone is a no-op at the end, so
      // rewind to 0 first to replay from the start.
      try {
        const totalDuration = readSafePlayerNumber(() => player.duration);
        const current = readSafePlayerNumber(() => player.currentTime);
        if (totalDuration > 0 && current >= totalDuration - 0.1) {
          // eslint-disable-next-line react-hooks/immutability
          player.currentTime = 0;
          setPositionRevision((r) => r + 1);
        }
        player.play();
      } catch {
        return;
      }
      if (minimalPlayPause) {
        showMinimalIndicator("play");
        onPlaybackStateChange?.(true);
        return;
      }
    }
    // Keep the controller up and restart the inactivity timer.
    setControlsVisible(true);
    scheduleHide();
  }, [player, scheduleHide, isActive, recordingLocked, isPlayerInError, minimalPlayPause, showMinimalIndicator, onPlaybackStateChange, persistCurrentPosition]);

  const handleVideoTap = useCallback(() => {
    if (minimalPlayPause) {
      handleTogglePlayPause();
      onPress?.();
      return;
    }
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
  }, [
    minimalPlayPause,
    handleTogglePlayPause,
    onPress,
    controlsVisible,
    clearHideTimer,
    scheduleHide,
  ]);

  const seekTo = useCallback(
    (targetSeconds: number) => {
      if (isPlayerInError) return;
      try {
        const total = readSafePlayerNumber(() => player.duration);
        const clamped = Math.min(
          Math.max(targetSeconds, 0),
          total > 0 ? total : targetSeconds
        );
        setSafePlayerCurrentTime(player, clamped);
        pendingRestoreTimeRef.current = 0;
        saveVideoPosition(positionKeyRef.current, clamped, total);
        setHasEnded(false);
        setPositionRevision((r) => r + 1);
      } catch {
        // Ignore if player was released during seek
      }
    },
    [player, isPlayerInError]
  );

  const handleSkip = useCallback(
    (deltaSeconds: number) => {
      if (isPlayerInError) return;
      try {
        player.seekBy(deltaSeconds);
        setHasEnded(false);
        setPositionRevision((r) => r + 1);
        setControlsVisible(true);
        scheduleHide();
      } catch {
        // Ignore if player was released
      }
    },
    [player, scheduleHide, isPlayerInError]
  );

  // Apply mute/unmute and loop immediately without recreating the player.
  // expo-video players are mutable shared objects, so `muted`/`loop` must be
  // set imperatively on the instance.
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/immutability
      player.muted = effectiveMuted;
      player.loop = loop;
    } catch {
      // Ignore if player was released
    }
  }, [player, effectiveMuted, loop]);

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

  // Pause immediately when voice comment recording starts; never auto-resume.
  useEffect(() => {
    return voiceCommentAudioCoordinator.subscribeRecordingLock((locked) => {
      setRecordingLocked(locked);
      if (locked) {
        setPausedByRecordingLock(true);
        try {
          player.pause();
        } catch {
          // Ignore if player was released
        }
      }
    });
  }, [player]);

  // Play only while active; pause when scrolled away or app backgrounds
  // (the feed drives `isActive` from viewability + AppState).
  useEffect(() => {
    if (!playerSource || hasTerminalError || recordingLocked) {
      try {
        persistCurrentPosition(player);
        player.pause();
      } catch {
        // Ignore
      }
      return;
    }
    try {
      if (shouldPlayVideo(isActive, autoplay) && !pausedByRecordingLock) {
        player.play();
      } else {
        persistCurrentPosition(player);
        player.pause();
      }
    } catch {
      // Ignore if player was released
    }
  }, [player, playerSource, isActive, autoplay, hasTerminalError, recordingLocked, pausedByRecordingLock, persistCurrentPosition]);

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
    if (posterSource) {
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
    }
    onFirstFrameRender?.();
  }, [activeUri, onFirstFrameRender, player, posterOpacity, posterSource, videoId]);

  if (isPlayerInError) {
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
      {minimalPlayPause ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.minimalPlayPauseOverlay,
            {
              opacity: minimalIndicatorOpacity,
              transform: [{ scale: minimalIndicatorScale }],
            },
          ]}>
          <View style={styles.minimalPlayPauseBadge}>
            <SymbolView
              name={
                minimalIndicatorKind === "pause"
                  ? { ios: "play.fill", android: "play_arrow", web: "play_arrow" }
                  : { ios: "pause.fill", android: "pause", web: "pause" }
              }
              size={34}
              tintColor={withAlpha(Colors.light.onMedia, 0.92)}
            />
          </View>
        </Animated.View>
      ) : null}
      {!minimalPlayPause && controlsVisible ? (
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
    bottom: 0,
    height: "100%",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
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
    flexDirection: "row",
    paddingBottom: 8,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  bottomBarReels: {
    flexDirection: "column",
    alignItems: "stretch",
    paddingBottom: 0,
    paddingHorizontal: 0,
  },
  scrubTimePill: {
    alignSelf: "center",
    backgroundColor: withAlpha(Colors.light.mediaBackground, 0.65),
    borderRadius: 999,
    marginBottom: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  scrubTimeText: {
    color: Colors.light.onMedia,
    fontSize: 12,
    fontVariant: ["tabular-nums"],
    fontWeight: "600",
  },
  seekTrack: {
    backgroundColor: "transparent",
    flex: 1,
    height: 40,
    justifyContent: "center",
  },
  seekTrackReels: {
    flex: 0,
    height: 40,
    width: "100%",
  },
  seekTrackBackground: {
    backgroundColor: withAlpha(Colors.light.onMedia, 0.28),
    borderRadius: 999,
    height: 2,
    left: 0,
    position: "absolute",
    right: 0,
    top: '50%',
    transform: [{ translateY: -1 }],
  },
  seekTrackScrubbed: {
    height: 4,
    top: '50%',
    transform: [{ translateY: -2 }],
  },
  seekFill: {
    backgroundColor: Colors.light.onMedia,
    borderRadius: 999,
    height: 2,
    left: 0,
    position: "absolute",
    top: '50%',
    transform: [{ translateY: -1 }],
  },
  seekFillScrubbed: {
    height: 4,
    top: '50%',
    transform: [{ translateY: -2 }],
  },
  seekThumb: {
    backgroundColor: Colors.light.onMedia,
    borderRadius: 5,
    height: 8,
    width: 8,
    marginLeft: -4,
    position: "absolute",
    top: '50%',
    transform: [{ translateY: -4 }],
  },
  seekThumbScrubbed: {
    borderRadius: 7,
    elevation: 3,
    height: 14,
    marginLeft: -7,
    shadowColor: Colors.light.shadow,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.45,
    shadowRadius: 3,
    transform: [{ translateY: -7 }],
    width: 14,
  },
  minimalPlayPauseOverlay: {
    alignItems: "center",
    bottom: 0,
    justifyContent: "center",
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
  minimalPlayPauseBadge: {
    alignItems: "center",
    backgroundColor: withAlpha(Colors.light.mediaBackground, 0.34),
    borderRadius: 999,
    height: 60,
    justifyContent: "center",
    paddingLeft: 2,
    width: 60,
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

