import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  type GestureResponderEvent,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  type AudioSource,
} from 'expo-audio';
import { AlertCircle, Pause, Play, RotateCcw } from 'lucide-react-native';

import { useTheme } from '@/hooks/use-theme';
import { voiceCommentAudioCoordinator } from '@/services/chat/audio-lifecycle';
import {
  buildFallbackAudioWaveform,
  formatAudioClock,
  resampleWaveform,
  seekFractionToSeconds,
} from './audio-post-helpers';

const VOICE_COMMENT_BAR_COUNT = 28;

export interface VoiceCommentPlayerProps {
  commentId: string;
  audioUrl: string | null;
  durationSeconds?: number | null;
  waveform?: number[] | null;
  uploadProgress?: number | null;
}

export function VoiceCommentPlayer({
  commentId,
  audioUrl,
  durationSeconds,
  waveform,
  uploadProgress,
}: VoiceCommentPlayerProps) {
  const theme = useTheme();
  const [activatedUri, setActivatedUri] = useState<string | null>(null);
  const [pendingPlay, setPendingPlay] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [scrubFraction, setScrubFraction] = useState<number | null>(null);
  const waveWidthRef = useRef(0);

  const isUploading = typeof uploadProgress === 'number' && uploadProgress < 100;
  const hasMedia = Boolean(audioUrl && audioUrl.trim().length > 0);
  const effectiveActivatedUri = hasMedia ? activatedUri : null;

  const audioSource = useMemo<AudioSource>(
    () => (effectiveActivatedUri ? { uri: effectiveActivatedUri } : null),
    [effectiveActivatedUri]
  );

  const player = useAudioPlayer(audioSource, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);

  const bars = useMemo(() => {
    if (Array.isArray(waveform) && waveform.length > 0) {
      return resampleWaveform(waveform, VOICE_COMMENT_BAR_COUNT);
    }
    return buildFallbackAudioWaveform(commentId, VOICE_COMMENT_BAR_COUNT);
  }, [commentId, waveform]);

  const totalDuration = useMemo(() => {
    if (status.duration > 0) return status.duration;
    if (typeof durationSeconds === 'number' && durationSeconds > 0) {
      return durationSeconds;
    }
    return 0;
  }, [durationSeconds, status.duration]);

  const pausePlayer = useCallback(() => {
    setPendingPlay(false);
    try {
      player.pause();
    } catch {
      // Ignore if player is already released
    }
  }, [player]);

  // Pause and release coordinator if the underlying URL disappears (e.g., comment deleted).
  useEffect(() => {
    if (!hasMedia) {
      try {
        player.pause();
      } catch {
        // Ignore
      }
      voiceCommentAudioCoordinator.release(commentId);
    }
  }, [commentId, hasMedia, player]);

  // Release coordinator on unmount.
  useEffect(() => {
    return () => {
      voiceCommentAudioCoordinator.release(commentId);
    };
  }, [commentId]);

  // Trigger deferred play once source finishes loading.
  useEffect(() => {
    if (!effectiveActivatedUri || !pendingPlay || !status.isLoaded) return;
    const id = setTimeout(() => {
      setPendingPlay(false);
      try {
        player.play();
      } catch {
        setPlaybackError('Unable to play audio');
      }
    }, 0);
    return () => clearTimeout(id);
  }, [effectiveActivatedUri, pendingPlay, player, status.isLoaded]);

  // Handle playback completion.
  useEffect(() => {
    if (status.didJustFinish) {
      voiceCommentAudioCoordinator.release(commentId);
      try {
        player.pause();
        void player.seekTo(0);
      } catch {
        // Ignore
      }
    }
  }, [commentId, player, status.didJustFinish]);

  // Listen for native playback errors immediately.
  useEffect(() => {
    const subscription = player.addListener('playbackStatusUpdate', (nextStatus) => {
      if (nextStatus.error) {
        setPendingPlay(false);
        voiceCommentAudioCoordinator.release(commentId);
        setPlaybackError(
          typeof nextStatus.error === 'string' && nextStatus.error.trim()
            ? 'Audio unavailable'
            : 'Audio unavailable'
        );
      }
    });
    return () => {
      subscription.remove();
    };
  }, [commentId, player]);

  // Fallback timeout only if player neither loads nor buffers for 20s.
  useEffect(() => {
    if (!effectiveActivatedUri || status.isLoaded || status.isBuffering) return;
    const timer = setTimeout(() => {
      if (!status.isLoaded && !status.isBuffering) {
        setPendingPlay(false);
        voiceCommentAudioCoordinator.release(commentId);
        setPlaybackError('Audio unavailable');
      }
    }, 20000);
    return () => clearTimeout(timer);
  }, [commentId, effectiveActivatedUri, status.isBuffering, status.isLoaded]);

  const handleTogglePlay = useCallback(async () => {
    if (!hasMedia || !audioUrl || isUploading) return;
    if (voiceCommentAudioCoordinator.isRecordingLocked()) return;
    const wasError = Boolean(playbackError);
    setPlaybackError(null);

    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
    } catch {
      // Best-effort audio mode configuration
    }

    if (status.playing) {
      pausePlayer();
      voiceCommentAudioCoordinator.release(commentId);
      return;
    }

    voiceCommentAudioCoordinator.claim(commentId, pausePlayer);

    if (wasError || !effectiveActivatedUri || effectiveActivatedUri !== audioUrl) {
      setPendingPlay(true);
      if (wasError && effectiveActivatedUri === audioUrl) {
        setActivatedUri(null);
        setTimeout(() => setActivatedUri(audioUrl), 0);
      } else {
        setActivatedUri(audioUrl);
      }
      return;
    }

    if (!status.isLoaded) {
      setPendingPlay(true);
      return;
    }

    if (totalDuration > 0 && status.currentTime >= totalDuration - 0.15) {
      try {
        await player.seekTo(0);
      } catch {
        // Ignore
      }
    }
    try {
      player.play();
    } catch {
      voiceCommentAudioCoordinator.release(commentId);
      setPlaybackError('Unable to play audio');
    }
  }, [
    audioUrl,
    commentId,
    effectiveActivatedUri,
    hasMedia,
    isUploading,
    pausePlayer,
    playbackError,
    player,
    status.currentTime,
    status.isLoaded,
    status.playing,
    totalDuration,
  ]);

  const handleSeekPress = useCallback(
    async (event: GestureResponderEvent) => {
      if (!effectiveActivatedUri || !status.isLoaded || totalDuration <= 0 || waveWidthRef.current <= 0) {
        return;
      }
      const x = event.nativeEvent.locationX;
      const fraction = Math.min(1, Math.max(0, x / waveWidthRef.current));
      setScrubFraction(fraction);
      const targetSeconds = seekFractionToSeconds(fraction, totalDuration);
      try {
        await player.seekTo(targetSeconds);
      } catch {
        // Ignore seek error
      } finally {
        setScrubFraction(null);
      }
    },
    [effectiveActivatedUri, player, status.isLoaded, totalDuration]
  );

  if (!hasMedia && !isUploading) {
    return (
      <View
        style={[
          styles.container,
          styles.unavailableRow,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
          },
        ]}
      >
        <AlertCircle size={15} color={theme.textSecondary} />
        <Text style={[styles.errorText, { color: theme.textSecondary }]}>
          Voice note unavailable
        </Text>
      </View>
    );
  }

  const isLoading =
    Boolean(effectiveActivatedUri) &&
    !status.isLoaded &&
    !playbackError &&
    pendingPlay;

  const progressFraction =
    scrubFraction !== null
      ? scrubFraction
      : totalDuration > 0
        ? Math.min(1, Math.max(0, status.currentTime / totalDuration))
        : 0;

  const displayTime =
    status.playing || status.currentTime > 0
      ? formatAudioClock(status.currentTime)
      : formatAudioClock(totalDuration);

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          playbackError
            ? 'Retry voice note'
            : status.playing
              ? 'Pause voice note'
              : 'Play voice note'
        }
        disabled={isUploading}
        onPress={() => void handleTogglePlay()}
        style={[
          styles.playButton,
          {
            backgroundColor: playbackError ? theme.backgroundSelected : theme.primary,
            opacity: isUploading ? 0.5 : 1,
          },
        ]}
      >
        {isLoading || isUploading ? (
          <ActivityIndicator size="small" color={theme.primaryForeground} />
        ) : playbackError ? (
          <RotateCcw size={14} color={theme.text} />
        ) : status.playing ? (
          <Pause size={14} color={theme.primaryForeground} fill={theme.primaryForeground} />
        ) : (
          <Play
            size={14}
            color={theme.primaryForeground}
            fill={theme.primaryForeground}
            style={{ marginLeft: 1 }}
          />
        )}
      </Pressable>

      <View style={styles.centerColumn}>
        {playbackError ? (
          <Text style={[styles.errorText, { color: theme.textSecondary }]}>
            {playbackError} · Tap to retry
          </Text>
        ) : (
          <Pressable
            onLayout={(e) => {
              waveWidthRef.current = e.nativeEvent.layout.width;
            }}
            onPress={(e) => void handleSeekPress(e)}
            style={styles.waveformRow}
            accessibilityLabel="Voice note waveform"
          >
            {bars.map((amp, idx) => {
              const barFraction = (idx + 0.5) / bars.length;
              const isPlayed = barFraction <= progressFraction;
              const height = Math.max(4, Math.round(amp * 22));
              return (
                <View
                  key={idx}
                  style={[
                    styles.waveBar,
                    {
                      height,
                      backgroundColor: isPlayed ? theme.primary : theme.border,
                    },
                  ]}
                />
              );
            })}
          </Pressable>
        )}
      </View>

      <Text style={[styles.durationText, { color: theme.textSecondary }]}>
        {isUploading ? `${Math.round(uploadProgress ?? 0)}%` : displayTime}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 6,
    maxWidth: 280,
  },
  unavailableRow: {
    paddingVertical: 7,
    gap: 6,
  },
  playButton: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerColumn: {
    flex: 1,
    justifyContent: 'center',
    minHeight: 24,
  },
  waveformRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 24,
    gap: 2,
  },
  waveBar: {
    flex: 1,
    borderRadius: 2,
    minWidth: 2,
    maxWidth: 4,
  },
  durationText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    minWidth: 32,
    textAlign: 'right',
  },
  errorText: {
    fontSize: 12,
  },
});
