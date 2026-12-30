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
  useAudioSampleListener,
  type AudioPlayer,
  type AudioSample,
  type AudioSource,
} from 'expo-audio';
import { Pause, Play, RotateCcw, Volume1, Volume2, VolumeX } from 'lucide-react-native';

import { withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { voiceCommentAudioCoordinator } from '@/services/chat/audio-lifecycle';
import { getStatusById } from '@/services/api/statuses.api';
import {
  canAttemptMediaLoad,
  clearMediaLoadFailure,
  isWorkerMediaUrlExpired,
  recordMediaLoadFailure,
  requestStatusMediaRefresh,
} from '@/services/media/status-media-urls';
import {
  AUDIO_PLAYBACK_SPEEDS,
  AUDIO_WAVEFORM_BAR_COUNT,
  type AudioPlaybackSpeed,
  buildFallbackAudioWaveform,
  clampAudioVolume,
  formatAudioClock,
  resampleWaveform,
  seekFractionToSeconds,
} from './audio-post-helpers';

const MAX_SAVED_POSITIONS = 200;
const savedPositionsByPostId = new Map<string, number>();

function setSavedPostPosition(postId: string, seconds: number) {
  if (!postId) return;
  if (savedPositionsByPostId.size >= MAX_SAVED_POSITIONS && !savedPositionsByPostId.has(postId)) {
    const oldestKey = savedPositionsByPostId.keys().next().value;
    if (oldestKey) savedPositionsByPostId.delete(oldestKey);
  }
  if (seconds <= 0.15) {
    savedPositionsByPostId.delete(postId);
  } else {
    savedPositionsByPostId.set(postId, seconds);
  }
}

/**
 * Applies speed and volume imperatively to an expo-audio shared AudioPlayer instance.
 */
function configureAudioPlayer(
  instance: AudioPlayer,
  speed: AudioPlaybackSpeed,
  volume: number,
  muted: boolean
) {
  try {
    instance.shouldCorrectPitch = true;
    instance.setPlaybackRate(speed, 'medium');
    instance.volume = muted ? 0 : volume;
    instance.muted = muted;
  } catch {
    // Player may still be preparing source
  }
}

export interface StatusAudioPlayerProps {
  postId: string;
  audioUrl: string;
  localUri?: string | null;
  durationSeconds?: number | null;
  waveform?: number[] | null;
  isActive?: boolean;
  eagerLoad?: boolean;
  offlineError?: string | null;
  onPlaybackStart?: () => void;
}

export function StatusAudioPlayer({
  postId,
  audioUrl,
  localUri,
  durationSeconds,
  waveform,
  isActive = true,
  eagerLoad = false,
  offlineError,
  onPlaybackStart,
}: StatusAudioPlayerProps) {
  const theme = useTheme();

  const preferredUri = localUri || audioUrl;
  const [activatedUri, setActivatedUri] = useState<string | null>(() =>
    eagerLoad && preferredUri && canAttemptMediaLoad(preferredUri)
      ? preferredUri
      : null
  );
  const [speed, setSpeed] = useState<AudioPlaybackSpeed>(1);
  const [volume, setVolume] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(false);
  const [lastNonZeroVolume, setLastNonZeroVolume] = useState<number>(1);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [scrubFraction, setScrubFraction] = useState<number | null>(null);
  const [liveBoost, setLiveBoost] = useState<number>(0);

  const waveWidthRef = useRef(0);
  const volumeWidthRef = useRef(0);
  const pendingAutoPlayRef = useRef(false);
  const pendingSeekSecondsRef = useRef<number | null>(
    savedPositionsByPostId.get(postId) ?? null
  );
  const speedRef = useRef<AudioPlaybackSpeed>(1);
  const effectiveVolumeRef = useRef<number>(1);
  const lastSampleUpdateRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const durationRef = useRef<number>(
    typeof durationSeconds === 'number' && durationSeconds > 0 ? durationSeconds : 0
  );
  const latestPositionRef = useRef<number>(savedPositionsByPostId.get(postId) ?? 0);

  const audioSource = useMemo<AudioSource>(
    () => (activatedUri ? { uri: activatedUri } : null),
    [activatedUri]
  );

  const player = useAudioPlayer(audioSource, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);

  const bars = useMemo(() => {
    if (Array.isArray(waveform) && waveform.length > 0) {
      return resampleWaveform(waveform, AUDIO_WAVEFORM_BAR_COUNT);
    }
    return buildFallbackAudioWaveform(postId || audioUrl, AUDIO_WAVEFORM_BAR_COUNT);
  }, [audioUrl, postId, waveform]);

  const totalDuration = useMemo(() => {
    if (status.duration > 0) return status.duration;
    if (typeof durationSeconds === 'number' && durationSeconds > 0) return durationSeconds;
    return 0;
  }, [durationSeconds, status.duration]);

  const rawCurrentTime = useMemo(() => {
    if (activatedUri && status.isLoaded) {
      return Math.max(0, status.currentTime);
    }
    return savedPositionsByPostId.get(postId) ?? 0;
  }, [activatedUri, postId, status.currentTime, status.isLoaded]);

  useEffect(() => {
    durationRef.current = totalDuration;
  }, [totalDuration]);

  useEffect(() => {
    isPlayingRef.current = Boolean(status.playing);
  }, [status.playing]);

  useEffect(() => {
    latestPositionRef.current = rawCurrentTime;
    if (status.playing || rawCurrentTime > 0.15) {
      setSavedPostPosition(postId, rawCurrentTime);
    }
  }, [postId, rawCurrentTime, status.playing]);

  useEffect(() => {
    speedRef.current = speed;
    const effVol = muted ? 0 : volume;
    effectiveVolumeRef.current = effVol;
    if (!activatedUri) return;
    configureAudioPlayer(player, speed, volume, muted);
  }, [activatedUri, muted, player, speed, volume]);

  // Keep player synchronized with native lifecycle events (completion, errors, initial load seek)
  useEffect(() => {
    const subscription = player.addListener('playbackStatusUpdate', (nextStatus) => {
      if (nextStatus.error) {
        pendingAutoPlayRef.current = false;
        const decision = recordMediaLoadFailure(activatedUri, nextStatus.error);
        if (decision.kind === 'auth_expired' && postId && !postId.startsWith('composer:')) {
          setActivatedUri(null);
          void requestStatusMediaRefresh(postId, getStatusById).then((fresh) => {
            if (fresh?.audioUrl && !isWorkerMediaUrlExpired(fresh.audioUrl)) {
              setPlaybackError(null);
              pendingAutoPlayRef.current = true;
              setActivatedUri(fresh.audioUrl);
              return;
            }
            setPlaybackError('Audio link expired. Please refresh the feed.');
          });
          return;
        }
        setPlaybackError(nextStatus.error);
      }

      if (nextStatus.isLoaded) {
        clearMediaLoadFailure(activatedUri);
        configureAudioPlayer(
          player,
          speedRef.current,
          effectiveVolumeRef.current,
          effectiveVolumeRef.current <= 0
        );

        const seekTarget = pendingSeekSecondsRef.current;
        if (seekTarget !== null) {
          pendingSeekSecondsRef.current = null;
          const clampedTarget =
            nextStatus.duration > 0
              ? Math.min(Math.max(0, seekTarget), Math.max(0, nextStatus.duration - 0.15))
              : Math.max(0, seekTarget);
          void player.seekTo(clampedTarget).catch(() => {});
        }

        if (pendingAutoPlayRef.current) {
          pendingAutoPlayRef.current = false;
          try {
            player.play();
            setPlaybackError(null);
          } catch (err) {
            setPlaybackError(
              err instanceof Error ? err.message : 'Unable to play this audio post.'
            );
          }
        }
      }

      if (nextStatus.didJustFinish) {
        setSavedPostPosition(postId, 0);
        setLiveBoost(0);
        try {
          player.pause();
          void player.seekTo(0).catch(() => {});
        } catch {
          // Ignore seek/pause error on end
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [activatedUri, player, postId]);

  // Real-time audio sample visualizer boost while playing (safe if sampling unavailable)
  useAudioSampleListener(player, (sample: AudioSample) => {
    if (!isPlayingRef.current) return;
    const now = Date.now();
    if (now - lastSampleUpdateRef.current < 75) return;
    lastSampleUpdateRef.current = now;

    const frames = sample.channels?.[0]?.frames;
    if (!frames || frames.length === 0) return;
    const step = Math.max(1, Math.floor(frames.length / 24));
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < frames.length; i += step) {
      const f = frames[i];
      sumSq += f * f;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    setLiveBoost(Math.min(0.28, rms * 0.45));
  });

  // Pause automatically when scrolled off, another audio post plays, or screen becomes inactive
  useEffect(() => {
    if (!isActive) {
      pendingAutoPlayRef.current = false;
      try {
        if (player.playing) {
          setSavedPostPosition(postId, player.currentTime);
          player.pause();
        }
      } catch {
        // Ignore teardown race
      }
    }
  }, [isActive, player, postId]);

  // Pause immediately when a voice comment recording starts; never auto-resume.
  useEffect(() => {
    return voiceCommentAudioCoordinator.subscribeRecordingLock((locked) => {
      if (!locked) return;
      pendingAutoPlayRef.current = false;
      try {
        if (player.playing) {
          setSavedPostPosition(postId, player.currentTime);
          player.pause();
        }
      } catch {
        // Ignore teardown race
      }
    });
  }, [player, postId]);

  // Save current position and pause when component unmounts
  useEffect(() => {
    return () => {
      setSavedPostPosition(postId, latestPositionRef.current);
      try {
        if (player.playing) {
          player.pause();
        }
      } catch {
        // Ignore released shared object error
      }
    };
  }, [player, postId]);

  const ensurePlaybackAudioMode = useCallback(async () => {
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
    } catch {
      // Non-fatal if OS ignores audio mode change
    }
  }, []);

  const startPlayback = useCallback(
    async (explicitSeekSeconds?: number) => {
      if (voiceCommentAudioCoordinator.isRecordingLocked()) {
        return;
      }
      if (offlineError && !localUri) {
        setPlaybackError(offlineError);
        return;
      }

      let uriToUse = localUri || audioUrl;
      if (!uriToUse) {
        setPlaybackError('Audio source is unavailable.');
        return;
      }

      if (!localUri && isWorkerMediaUrlExpired(uriToUse) && postId && !postId.startsWith('composer:')) {
        const refreshed = await requestStatusMediaRefresh(postId, getStatusById);
        if (refreshed?.audioUrl && !isWorkerMediaUrlExpired(refreshed.audioUrl)) {
          uriToUse = refreshed.audioUrl;
        } else {
          setPlaybackError('Audio link expired. Please refresh the feed.');
          return;
        }
      }

      if (!localUri && !canAttemptMediaLoad(uriToUse)) {
        setPlaybackError('Audio is temporarily unavailable.');
        return;
      }

      setPlaybackError(null);
      onPlaybackStart?.();
      await ensurePlaybackAudioMode();

      if (!activatedUri || activatedUri !== uriToUse) {
        pendingSeekSecondsRef.current =
          explicitSeekSeconds !== undefined
            ? explicitSeekSeconds
            : savedPositionsByPostId.get(postId) ?? null;
        pendingAutoPlayRef.current = true;
        setActivatedUri(uriToUse);
        return;
      }

      if (!status.isLoaded) {
        if (explicitSeekSeconds !== undefined) {
          pendingSeekSecondsRef.current = explicitSeekSeconds;
        }
        pendingAutoPlayRef.current = true;
        return;
      }

      try {
        if (explicitSeekSeconds !== undefined) {
          await player.seekTo(explicitSeekSeconds);
        } else if (
          status.didJustFinish ||
          (totalDuration > 0 && status.currentTime >= totalDuration - 0.15)
        ) {
          await player.seekTo(0);
        }
        configureAudioPlayer(
          player,
          speedRef.current,
          effectiveVolumeRef.current,
          effectiveVolumeRef.current <= 0
        );
        player.play();
      } catch (err) {
        setPlaybackError(
          err instanceof Error ? err.message : 'Unable to start audio playback.'
        );
      }
    },
    [
      activatedUri,
      audioUrl,
      ensurePlaybackAudioMode,
      localUri,
      offlineError,
      onPlaybackStart,
      player,
      postId,
      status.currentTime,
      status.didJustFinish,
      status.isLoaded,
      totalDuration,
    ]
  );

  const handleTogglePlay = useCallback(() => {
    if (status.playing) {
      try {
        setSavedPostPosition(postId, player.currentTime);
        player.pause();
      } catch {
        // Ignore pause error
      }
      return;
    }
    void startPlayback();
  }, [player, postId, startPlayback, status.playing]);

  const handleSeekByFraction = useCallback(
    async (fraction: number, resumeIfPaused = false) => {
      const targetDur = durationRef.current;
      const clampedFrac = Math.min(1, Math.max(0, fraction));
      const targetSec = seekFractionToSeconds(clampedFrac, targetDur);
      setSavedPostPosition(postId, targetSec);

      if (!activatedUri) {
        if (resumeIfPaused) {
          await startPlayback(targetSec);
        } else {
          pendingSeekSecondsRef.current = targetSec;
        }
        return;
      }

      if (!status.isLoaded) {
        pendingSeekSecondsRef.current = targetSec;
        if (resumeIfPaused) pendingAutoPlayRef.current = true;
        return;
      }

      try {
        await player.seekTo(targetSec);
        if (
          resumeIfPaused &&
          !player.playing &&
          !voiceCommentAudioCoordinator.isRecordingLocked()
        ) {
          onPlaybackStart?.();
          await ensurePlaybackAudioMode();
          player.play();
        }
      } catch {
        // Ignore transient seek failure
      }
    },
    [
      activatedUri,
      ensurePlaybackAudioMode,
      onPlaybackStart,
      player,
      postId,
      startPlayback,
      status.isLoaded,
    ]
  );

  const fractionFromLocationX = useCallback((locationX: number, width: number) => {
    if (width <= 0) return 0;
    return Math.min(1, Math.max(0, locationX / width));
  }, []);

  const handleWaveformGrantOrMove = useCallback(
    (evt: GestureResponderEvent) => {
      const frac = fractionFromLocationX(
        evt.nativeEvent.locationX,
        waveWidthRef.current
      );
      setScrubFraction(frac);
    },
    [fractionFromLocationX]
  );

  const handleWaveformRelease = useCallback(
    (evt: GestureResponderEvent) => {
      const frac = fractionFromLocationX(
        evt.nativeEvent.locationX,
        waveWidthRef.current
      );
      setScrubFraction(null);
      void handleSeekByFraction(frac, true);
    },
    [fractionFromLocationX, handleSeekByFraction]
  );

  const handleWaveformTerminate = useCallback(() => {
    setScrubFraction(null);
  }, []);

  const applyVolume = useCallback(
    (nextVol: number) => {
      const clamped = clampAudioVolume(nextVol);
      const nextMuted = clamped <= 0.02;
      setVolume(clamped);
      if (!nextMuted) {
        setLastNonZeroVolume(clamped);
        setMuted(false);
      } else {
        setMuted(true);
      }
      if (activatedUri && status.isLoaded) {
        configureAudioPlayer(player, speedRef.current, clamped, nextMuted);
      }
    },
    [activatedUri, player, status.isLoaded]
  );

  const handleVolumeGrantOrMove = useCallback(
    (evt: GestureResponderEvent) => {
      const frac = fractionFromLocationX(
        evt.nativeEvent.locationX,
        volumeWidthRef.current
      );
      applyVolume(frac);
    },
    [applyVolume, fractionFromLocationX]
  );

  const handleToggleMute = useCallback(() => {
    if (muted || volume <= 0.02) {
      const restored = lastNonZeroVolume > 0.05 ? lastNonZeroVolume : 0.85;
      setMuted(false);
      setVolume(restored);
      if (activatedUri && status.isLoaded) {
        configureAudioPlayer(player, speedRef.current, restored, false);
      }
    } else {
      setLastNonZeroVolume(volume);
      setMuted(true);
      if (activatedUri && status.isLoaded) {
        configureAudioPlayer(player, speedRef.current, volume, true);
      }
    }
  }, [activatedUri, lastNonZeroVolume, muted, player, status.isLoaded, volume]);

  const handleSelectSpeed = useCallback(
    (nextSpeed: AudioPlaybackSpeed) => {
      setSpeed(nextSpeed);
      if (activatedUri && status.isLoaded) {
        configureAudioPlayer(
          player,
          nextSpeed,
          effectiveVolumeRef.current,
          muted
        );
      }
    },
    [activatedUri, muted, player, status.isLoaded]
  );

  const isBufferingSource =
    Boolean(activatedUri) &&
    ((!status.isLoaded && !playbackError) || (status.isBuffering && status.playing));

  const effectiveFraction =
    scrubFraction !== null
      ? scrubFraction
      : totalDuration > 0
        ? Math.min(1, Math.max(0, rawCurrentTime / totalDuration))
        : 0;

  const displayCurrentSeconds =
    scrubFraction !== null
      ? seekFractionToSeconds(scrubFraction, totalDuration)
      : rawCurrentTime;

  const activeVolume = muted ? 0 : volume;
  const activeBarIndex = Math.round(effectiveFraction * Math.max(0, bars.length - 1));
  const isPlaying = Boolean(status.playing);

  // Adaptive audio card using QMeet's active theme tokens
  const cardSurfaceColor = theme.backgroundElement;
  const cardBorderColor = isPlaying
    ? withAlpha(theme.primaryRing, 0.75)
    : theme.border;
  const cardDividerColor = theme.border;
  const barInactiveColor = theme.mutedTrack;
  const controlPillBg = theme.controlPillBg;
  const primaryText = theme.text;
  const mutedText = theme.textSecondary;
  const VolumeIcon = activeVolume <= 0.02 ? VolumeX : activeVolume < 0.5 ? Volume1 : Volume2;

  return (
    <View style={styles.outerCenterWrap}>
      <View
        style={[
          styles.card,
          {
            backgroundColor: cardSurfaceColor,
            borderColor: cardBorderColor,
          },
        ]}
      >
        {/* Main Row: Play/Pause + Interactive Waveform */}
        <View style={styles.mainRow}>
          <View
            style={[
              styles.playButtonRing,
              isPlaying
                ? {
                    borderColor: withAlpha(theme.primaryRing, 0.55),
                    backgroundColor: withAlpha(theme.primary, 0.12),
                  }
                : styles.playButtonRingIdle,
            ]}
          >
            <Pressable
              onPress={handleTogglePlay}
              accessibilityRole="button"
              accessibilityLabel={isPlaying ? 'Pause audio' : 'Play audio'}
              style={({ pressed }) => [
                styles.playButton,
                { backgroundColor: theme.primary },
                pressed ? styles.playButtonPressed : null,
              ]}
            >
              {isBufferingSource ? (
                <ActivityIndicator size="small" color={theme.primaryForeground} />
              ) : isPlaying ? (
                <Pause size={19} color={theme.primaryForeground} fill={theme.primaryForeground} />
              ) : (
                <Play size={19} color={theme.primaryForeground} fill={theme.primaryForeground} style={styles.playIconShift} />
              )}
            </Pressable>
          </View>

          <View style={styles.waveColumn}>
            <View
              style={styles.waveformTouchArea}
              onLayout={(e) => {
                waveWidthRef.current = e.nativeEvent.layout.width;
              }}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderGrant={handleWaveformGrantOrMove}
              onResponderMove={handleWaveformGrantOrMove}
              onResponderRelease={handleWaveformRelease}
              onResponderTerminate={handleWaveformTerminate}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Audio waveform seek slider"
            >
              {bars.map((amp, idx) => {
                const barFraction = (idx + 0.5) / bars.length;
                const isPlayed = barFraction <= effectiveFraction;
                const isNearHead =
                  isPlaying && Math.abs(idx - activeBarIndex) <= 2;
                const modulatedAmp = isNearHead
                  ? Math.min(1, amp + liveBoost * (1 - Math.abs(idx - activeBarIndex) * 0.28))
                  : amp;
                const heightPx = Math.max(5, Math.round(modulatedAmp * 30));

                return (
                  <View
                    key={idx}
                    style={[
                      styles.waveBar,
                      {
                        height: heightPx,
                        backgroundColor: isPlayed ? theme.primary : barInactiveColor,
                        opacity: isNearHead ? 1 : isPlayed ? 0.96 : 0.8,
                      },
                    ]}
                  />
                );
              })}
            </View>

            <View style={styles.timeRow}>
              <Text style={[styles.timeText, { color: primaryText }]}>
                {formatAudioClock(displayCurrentSeconds)}
              </Text>
              <Text style={[styles.timeText, { color: mutedText }]}>
                {formatAudioClock(totalDuration)}
              </Text>
            </View>
          </View>
        </View>

        {/* Bottom Controls: Playback Speed (1x, 1.5x, 2x) + Volume Control */}
        <View style={[styles.controlsRow, { borderTopColor: cardDividerColor }]}>
          <View style={[styles.speedGroup, { backgroundColor: controlPillBg }]}>
            {AUDIO_PLAYBACK_SPEEDS.map((option) => {
              const selected = speed === option;
              return (
                <Pressable
                  key={option}
                  onPress={() => handleSelectSpeed(option)}
                  accessibilityRole="button"
                  accessibilityLabel={`Playback speed ${option}x`}
                  style={[
                    styles.speedChip,
                    selected ? { backgroundColor: theme.primary } : null,
                  ]}
                >
                  <Text
                    style={[
                      styles.speedChipText,
                      { color: selected ? theme.primaryForeground : mutedText },
                    ]}
                  >
                    {option}x
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.volumeGroup}>
            <Pressable
              onPress={handleToggleMute}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={activeVolume <= 0.02 ? 'Unmute audio' : 'Mute audio'}
              style={styles.muteButton}
            >
              <VolumeIcon
                size={16}
                color={activeVolume <= 0.02 ? theme.error : primaryText}
              />
            </Pressable>

            <View
              style={styles.volumeTrackTouch}
              onLayout={(e) => {
                volumeWidthRef.current = e.nativeEvent.layout.width;
              }}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderGrant={handleVolumeGrantOrMove}
              onResponderMove={handleVolumeGrantOrMove}
              accessible
              accessibilityRole="adjustable"
              accessibilityLabel="Audio volume control"
            >
              <View style={[styles.volumeTrackBg, { backgroundColor: barInactiveColor }]}>
                <View
                  style={[
                    styles.volumeTrackFill,
                    {
                      backgroundColor: theme.primary,
                      width: `${Math.round(activeVolume * 100)}%`,
                    },
                  ]}
                />
              </View>
              <View
                style={[
                  styles.volumeThumb,
                  {
                    backgroundColor: theme.primary,
                    borderColor: cardSurfaceColor,
                    left: `${Math.round(activeVolume * 100)}%`,
                  },
                ]}
              />
            </View>
          </View>
        </View>

        {playbackError || (offlineError && !localUri) ? (
          <View style={styles.errorRow}>
            <Text style={[styles.errorText, { color: theme.error }]} numberOfLines={2}>
              {playbackError || offlineError}
            </Text>
            <Pressable
              onPress={() => {
                setPlaybackError(null);
                setActivatedUri(null);
                void startPlayback();
              }}
              style={[styles.retryChip, { backgroundColor: controlPillBg }]}
            >
              <RotateCcw size={12} color={primaryText} />
              <Text style={[styles.retryChipText, { color: primaryText }]}>Retry</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  outerCenterWrap: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    width: '100%',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10,
  },
  mainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  playButtonRing: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  playButtonRingIdle: {
    borderColor: 'transparent',
    backgroundColor: 'transparent',
  },
  playButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playButtonPressed: {
    transform: [{ scale: 0.95 }],
    opacity: 0.9,
  },
  playIconShift: {
    marginLeft: 2,
  },
  waveColumn: {
    flex: 1,
    gap: 5,
  },
  waveformTouchArea: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
  },
  waveBar: {
    flex: 1,
    maxWidth: 3.5,
    minWidth: 2,
    borderRadius: 999,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timeText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  speedGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    padding: 3,
    gap: 2,
  },
  speedChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  speedChipText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  volumeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    maxWidth: 150,
    justifyContent: 'flex-end',
  },
  muteButton: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  volumeTrackTouch: {
    flex: 1,
    height: 24,
    justifyContent: 'center',
    position: 'relative',
  },
  volumeTrackBg: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  volumeTrackFill: {
    height: '100%',
    borderRadius: 2,
  },
  volumeThumb: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    marginLeft: -6,
    top: 6,
    borderWidth: 1.5,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '500',
  },
  retryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  retryChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
