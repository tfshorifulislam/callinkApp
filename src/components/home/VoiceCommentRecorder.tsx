import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from 'expo-audio';
import { File } from 'expo-file-system';
import { Mic, Pause, Play, RotateCcw, Send, Square, Trash2 } from 'lucide-react-native';

import { useTheme } from '@/hooks/use-theme';
import {
  MAX_VOICE_COMMENT_BYTES,
  MAX_VOICE_COMMENT_DURATION_SECONDS,
} from '@/services/api/comments.api';
import { readLocalFileAsArrayBuffer } from '@/services/api/upload-utils';
import {
  deleteTempAudioFile,
  voiceCommentAudioCoordinator,
} from '@/services/chat/audio-lifecycle';
import {
  extractWaveformFromAudioBytes,
  formatAudioClock,
  meteringDbToAmplitude,
  resampleWaveform,
} from './audio-post-helpers';
import { VoiceCommentPlayer } from './VoiceCommentPlayer';

const MAX_RECORDING_MS = MAX_VOICE_COMMENT_DURATION_SECONDS * 1000;
const LIVE_BAR_COUNT = 26;

/**
 * Cross-platform voice comment recording preset targeting 32 kbps, 24 kHz mono.
 * Native iOS & Android use AAC-in-MP4 (.m4a) because neither AVAudioRecorder
 * nor expo-audio's Android MediaRecorder exposes an Opus encoder natively;
 * Web uses WebM/Opus at 32 kbps. Both stay well under the 1 MB cap for 30s.
 */
const VOICE_COMMENT_RECORDING_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 24000,
  numberOfChannels: 1,
  bitRate: 32000,
  isMeteringEnabled: true,
  android: {
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.LOW,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: 'audio/webm;codecs=opus',
    bitsPerSecond: 32000,
  },
};

export interface RecordedVoiceComment {
  uri: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  durationSeconds: number;
  waveform: number[];
}

export interface VoiceCommentRecorderProps {
  onCancel: () => void;
  onSend: (recording: RecordedVoiceComment) => Promise<void>;
  uploadProgress: number | null;
  sending: boolean;
}

export function VoiceCommentRecorder({
  onCancel,
  onSend,
  uploadProgress,
  sending,
}: VoiceCommentRecorderProps) {
  const theme = useTheme();
  const audioRecorder = useAudioRecorder(VOICE_COMMENT_RECORDING_OPTIONS);

  const [mode, setMode] = useState<'recording' | 'preview' | 'error'>('recording');
  const [paused, setPaused] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(() =>
    Array.from({ length: LIVE_BAR_COUNT }, () => 0.14)
  );
  const [recorded, setRecorded] = useState<RecordedVoiceComment | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const finalizingRef = useRef(false);
  const recordedUriRef = useRef<string | null>(null);
  const liveSamplesRef = useRef<number[]>([]);
  const elapsedMsRef = useRef(0);
  const recorderId = useId();
  const lockToken = `voice-comment-recorder:${recorderId}`;

  const cleanupUri = useCallback((uri: string | null) => {
    if (uri) {
      deleteTempAudioFile(uri);
    }
  }, []);

  const stopRecorderSilently = useCallback(async () => {
    try {
      const s = audioRecorder.getStatus();
      if (s.isRecording) {
        await audioRecorder.stop();
      }
    } catch {
      // Ignore
    }
  }, [audioRecorder]);

  const startRecording = useCallback(async () => {
    setErrorMessage(null);
    setPaused(false);
    setElapsedMs(0);
    elapsedMsRef.current = 0;
    liveSamplesRef.current = [];
    setLiveBars(Array.from({ length: LIVE_BAR_COUNT }, () => 0.14));
    finalizingRef.current = false;

    if (recordedUriRef.current) {
      cleanupUri(recordedUriRef.current);
      recordedUriRef.current = null;
    }
    setRecorded(null);

    try {
      voiceCommentAudioCoordinator.acquireRecordingLock(lockToken);
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        voiceCommentAudioCoordinator.releaseRecordingLock(lockToken);
        if (!mountedRef.current) return;
        setMode('error');
        setErrorMessage('Microphone permission is required to record a voice comment.');
        return;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record({ forDuration: MAX_VOICE_COMMENT_DURATION_SECONDS });
      if (mountedRef.current) {
        setMode('recording');
      }
    } catch {
      voiceCommentAudioCoordinator.releaseRecordingLock(lockToken);
      if (!mountedRef.current) return;
      setMode('error');
      setErrorMessage('Unable to start microphone recording.');
    }
  }, [audioRecorder, cleanupUri, lockToken]);

  const finalizeRecording = useCallback(async () => {
    if (finalizingRef.current) return;
    finalizingRef.current = true;

    try {
      const snapshot = audioRecorder.getStatus();
      if (snapshot.isRecording) {
        await audioRecorder.stop();
      }
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});

      const uri = audioRecorder.uri;
      if (!uri) {
        if (mountedRef.current) {
          setMode('error');
          setErrorMessage('Recording produced no audio.');
        }
        return;
      }

      recordedUriRef.current = uri;

      let byteSize = 0;
      let bytes: Uint8Array | null = null;
      try {
        const buffer = await readLocalFileAsArrayBuffer(uri);
        bytes = new Uint8Array(buffer);
        byteSize = bytes.byteLength;
      } catch {
        if (Platform.OS !== 'web') {
          try {
            const file = new File(uri);
            byteSize = file.size ?? 0;
          } catch {
            byteSize = 0;
          }
        }
      }

      if (byteSize <= 0) {
        cleanupUri(uri);
        recordedUriRef.current = null;
        if (mountedRef.current) {
          setMode('error');
          setErrorMessage('Recorded audio file is empty.');
        }
        return;
      }

      if (byteSize > MAX_VOICE_COMMENT_BYTES) {
        cleanupUri(uri);
        recordedUriRef.current = null;
        if (mountedRef.current) {
          setMode('error');
          setErrorMessage('Voice comment exceeds the 1 MB maximum size.');
        }
        return;
      }

      const durationSeconds = Math.min(
        MAX_VOICE_COMMENT_DURATION_SECONDS,
        Math.max(1, Number((elapsedMsRef.current / 1000).toFixed(2)))
      );

      const waveform =
        liveSamplesRef.current.length >= 6
          ? resampleWaveform(liveSamplesRef.current, LIVE_BAR_COUNT)
          : bytes
            ? extractWaveformFromAudioBytes(bytes, LIVE_BAR_COUNT)
            : Array.from({ length: LIVE_BAR_COUNT }, () => 0.3);

      const isWeb = Platform.OS === 'web';
      const fileName = `voice-comment-${Date.now()}.${isWeb ? 'webm' : 'm4a'}`;
      const mimeType = isWeb ? 'audio/webm' : 'audio/mp4';

      if (mountedRef.current) {
        setRecorded({
          uri,
          fileName,
          mimeType,
          byteSize,
          durationSeconds,
          waveform,
        });
        setMode('preview');
      }
    } catch {
      if (mountedRef.current) {
        setMode('error');
        setErrorMessage('Failed to process recorded audio.');
      }
    } finally {
      voiceCommentAudioCoordinator.releaseRecordingLock(lockToken);
      finalizingRef.current = false;
    }
  }, [audioRecorder, cleanupUri, lockToken]);

  // Start recording immediately on mount; clean up on unmount.
  useEffect(() => {
    mountedRef.current = true;
    const initTimer = setTimeout(() => {
      if (mountedRef.current) {
        void startRecording();
      }
    }, 0);
    return () => {
      clearTimeout(initTimer);
      mountedRef.current = false;
      voiceCommentAudioCoordinator.releaseRecordingLock(lockToken);
      void stopRecorderSilently();
      void setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      }).catch(() => {});
      if (recordedUriRef.current) {
        cleanupUri(recordedUriRef.current);
        recordedUriRef.current = null;
      }
    };
  }, [cleanupUri, lockToken, startRecording, stopRecorderSilently]);

  // Poll recorder metering and elapsed time while recording.
  useEffect(() => {
    if (mode !== 'recording' || paused) return;

    const timer = setInterval(() => {
      if (!mountedRef.current) return;
      const s = audioRecorder.getStatus();
      if (typeof s.metering === 'number') {
        const amp = meteringDbToAmplitude(s.metering);
        liveSamplesRef.current.push(amp);
        setLiveBars((prev) => [...prev.slice(1), amp]);
      }

      const nextMs = Math.min(MAX_RECORDING_MS, elapsedMsRef.current + 120);
      elapsedMsRef.current = nextMs;
      setElapsedMs(nextMs);

      if (nextMs >= MAX_RECORDING_MS) {
        void finalizeRecording();
      }
    }, 120);

    return () => clearInterval(timer);
  }, [audioRecorder, finalizeRecording, mode, paused]);

  const handleTogglePause = useCallback(() => {
    if (mode !== 'recording') return;
    try {
      if (paused) {
        audioRecorder.record();
        setPaused(false);
      } else {
        audioRecorder.pause();
        setPaused(true);
      }
    } catch {
      // Ignore if platform recorder cannot toggle pause
    }
  }, [audioRecorder, mode, paused]);

  const handleDiscard = useCallback(async () => {
    await stopRecorderSilently();
    voiceCommentAudioCoordinator.releaseRecordingLock(lockToken);
    voiceCommentAudioCoordinator.pauseAll();
    if (recordedUriRef.current) {
      cleanupUri(recordedUriRef.current);
      recordedUriRef.current = null;
    }
    setRecorded(null);
    onCancel();
  }, [cleanupUri, lockToken, onCancel, stopRecorderSilently]);

  const handleReRecord = useCallback(async () => {
    await stopRecorderSilently();
    voiceCommentAudioCoordinator.pauseAll();
    await startRecording();
  }, [startRecording, stopRecorderSilently]);

  const handleSendPress = useCallback(async () => {
    if (!recorded || sending) return;
    voiceCommentAudioCoordinator.pauseAll();
    await onSend(recorded);
  }, [onSend, recorded, sending]);

  if (mode === 'error') {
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
        <Text style={[styles.errorText, { color: theme.text }]} numberOfLines={2}>
          {errorMessage ?? 'Recording failed.'}
        </Text>
        <View style={styles.actionsRow}>
          <Pressable
            accessibilityLabel="Retry recording"
            onPress={() => void handleReRecord()}
            style={[styles.iconBtn, { backgroundColor: theme.backgroundSelected }]}
          >
            <RotateCcw size={16} color={theme.text} />
          </Pressable>
          <Pressable
            accessibilityLabel="Cancel voice comment"
            onPress={() => void handleDiscard()}
            style={[styles.iconBtn, { backgroundColor: theme.backgroundSelected }]}
          >
            <Trash2 size={16} color={theme.textSecondary} />
          </Pressable>
        </View>
      </View>
    );
  }

  if (mode === 'preview' && recorded) {
    return (
      <View
        style={[
          styles.previewWrapper,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
          },
        ]}
      >
        <View style={styles.previewPlayerSlot}>
          <VoiceCommentPlayer
            commentId="voice-comment-preview"
            audioUrl={recorded.uri}
            durationSeconds={recorded.durationSeconds}
            waveform={recorded.waveform}
            uploadProgress={sending ? uploadProgress : null}
          />
        </View>
        <View style={styles.actionsRow}>
          <Pressable
            accessibilityLabel="Delete voice recording"
            disabled={sending}
            onPress={() => void handleDiscard()}
            style={[
              styles.iconBtn,
              {
                backgroundColor: theme.backgroundSelected,
                opacity: sending ? 0.45 : 1,
              },
            ]}
          >
            <Trash2 size={16} color={theme.textSecondary} />
          </Pressable>
          <Pressable
            accessibilityLabel="Re-record voice comment"
            disabled={sending}
            onPress={() => void handleReRecord()}
            style={[
              styles.iconBtn,
              {
                backgroundColor: theme.backgroundSelected,
                opacity: sending ? 0.45 : 1,
              },
            ]}
          >
            <Mic size={16} color={theme.text} />
          </Pressable>
          <Pressable
            accessibilityLabel="Send voice comment"
            disabled={sending}
            onPress={() => void handleSendPress()}
            style={[
              styles.sendBtn,
              {
                backgroundColor: theme.primary,
                opacity: sending ? 0.7 : 1,
              },
            ]}
          >
            {sending ? (
              <ActivityIndicator size="small" color={theme.primaryForeground} />
            ) : (
              <Send size={16} color={theme.primaryForeground} />
            )}
          </Pressable>
        </View>
      </View>
    );
  }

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
        accessibilityLabel="Discard recording"
        onPress={() => void handleDiscard()}
        style={[styles.iconBtn, { backgroundColor: theme.backgroundSelected }]}
      >
        <Trash2 size={16} color={theme.textSecondary} />
      </Pressable>

      <View style={styles.liveWaveRow}>
        {liveBars.map((amp, idx) => (
          <View
            key={idx}
            style={[
              styles.liveBar,
              {
                height: Math.max(4, Math.round(amp * 22)),
                backgroundColor: paused ? theme.border : theme.primary,
              },
            ]}
          />
        ))}
      </View>

      <Text style={[styles.timerText, { color: theme.text }]}>
        {formatAudioClock(elapsedMs / 1000)} / {formatAudioClock(MAX_VOICE_COMMENT_DURATION_SECONDS)}
      </Text>

      <Pressable
        accessibilityLabel={paused ? 'Resume recording' : 'Pause recording'}
        onPress={handleTogglePause}
        style={[styles.iconBtn, { backgroundColor: theme.backgroundSelected }]}
      >
        {paused ? (
          <Play size={16} color={theme.text} />
        ) : (
          <Pause size={16} color={theme.text} />
        )}
      </Pressable>

      <Pressable
        accessibilityLabel="Stop and preview recording"
        onPress={() => void finalizeRecording()}
        style={[styles.sendBtn, { backgroundColor: theme.primary }]}
      >
        <Square size={14} color={theme.primaryForeground} fill={theme.primaryForeground} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  previewPlayerSlot: {
    flex: 1,
    marginTop: -6,
  },
  liveWaveRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: 24,
    gap: 2,
  },
  liveBar: {
    flex: 1,
    borderRadius: 2,
    minWidth: 2,
    maxWidth: 4,
  },
  timerText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: {
    flex: 1,
    fontSize: 12,
  },
});
