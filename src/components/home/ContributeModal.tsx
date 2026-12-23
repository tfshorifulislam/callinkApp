import {
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { SymbolView } from 'expo-symbols';
import { Mic, Pause, Play, Square, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import {
  MAX_SPARK_AUDIO_BYTES,
  MAX_SPARK_AUDIO_DURATION_SECONDS,
  ApiError,
  createSparkContribution,
  createStatusSpark,
} from '@/services/api/sparks.api';
import { readLocalFileAsArrayBuffer } from '@/services/api/upload-utils';
import {
  AUDIO_WAVEFORM_BAR_COUNT,
  buildFallbackAudioWaveform,
  extractWaveformFromAudioBytes,
  formatAudioClock,
  meteringDbToAmplitude,
  resampleWaveform,
} from './audio-post-helpers';
import { StatusAudioPlayer } from './StatusAudioPlayer';

const MAX_SPARK_CAPTION_LENGTH = 700;

type ContributeModalProps = {
  visible: boolean;
  onClose: () => void;
  /** The Spark being contributed to (existing Spark flow). */
  sparkId?: string;
  /** The Status a new Spark is being created for (status Spark flow). */
  statusId?: string;
  sparkType: 'image' | 'audio';
  onContributed?: (contributionCount: number) => void;
};

type ContributionMedia = {
  uri: string;
  fileName: string;
  mimeType: string;
  durationSeconds?: number;
  byteSize?: number;
  waveform?: number[];
};

const AUDIO_RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

async function probeAudioDurationSeconds(uri: string): Promise<number> {
  const probePlayer = createAudioPlayer({ uri }, { updateInterval: 100 });
  return await new Promise<number>((resolve, reject) => {
    let settled = false;
    let sub: { remove: () => void } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      try {
        sub?.remove();
      } catch {
        // Ignore
      }
      try {
        probePlayer.remove();
      } catch {
        // Ignore
      }
    };

    const finishSuccess = (dur: number) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(dur);
    };

    const finishError = (msg: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(msg));
    };

    try {
      const initialDur = probePlayer.duration;
      if (Number.isFinite(initialDur) && initialDur > 0) {
        finishSuccess(initialDur);
        return;
      }
    } catch {
      // Wait for playbackStatusUpdate event
    }

    sub = probePlayer.addListener('playbackStatusUpdate', (next) => {
      if (next.error) {
        finishError(next.error);
        return;
      }
      if (Number.isFinite(next.duration) && next.duration > 0) {
        finishSuccess(next.duration);
      }
    });

    timer = setTimeout(() => {
      try {
        const dur = probePlayer.duration;
        if (Number.isFinite(dur) && dur > 0) {
          finishSuccess(dur);
          return;
        }
      } catch {
        // Ignore
      }
      finishError('Could not determine audio duration.');
    }, 5000);
  });
}

export function ContributeModal({
  visible,
  onClose,
  sparkId,
  statusId,
  sparkType,
  onContributed,
}: ContributeModalProps) {
  const theme = useTheme();
  const [content, setContent] = useState('');
  const [mediaType, setMediaType] = useState<'none' | 'image' | 'audio'>('none');
  const [pickedMedia, setPickedMedia] = useState<ContributionMedia | null>(null);
  const [posting, setPosting] = useState(false);
  const publishingRef = useRef(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const audioRecorder = useAudioRecorder(AUDIO_RECORDING_OPTIONS);
  const [recordMode, setRecordMode] = useState(false);
  const [recordPaused, setRecordPaused] = useState(false);
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const [liveRecordBars, setLiveRecordBars] = useState<number[]>([]);
  const [finalizingRecording, setFinalizingRecording] = useState(false);
  const liveSamplesRef = useRef<number[]>([]);
  const stoppingRecordRef = useRef(false);

  const resetRecordingState = useCallback(async () => {
    try {
      const current = audioRecorder.getStatus();
      if (current.isRecording) {
        await audioRecorder.stop();
      }
    } catch {
      // Ignore if recorder wasn't active
    }
    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch {
      // Non-fatal
    }
    liveSamplesRef.current = [];
    setLiveRecordBars([]);
    setRecordElapsedMs(0);
    setRecordPaused(false);
    setRecordMode(false);
  }, [audioRecorder]);

  const handleCloseModal = useCallback(() => {
    void resetRecordingState();
    onClose();
  }, [onClose, resetRecordingState]);

  const finalizeRecording = useCallback(async () => {
    if (stoppingRecordRef.current) return;
    stoppingRecordRef.current = true;
    setFinalizingRecording(true);
    try {
      const snapshot = audioRecorder.getStatus();
      const recordedMs = Math.max(snapshot.durationMillis || 0, recordElapsedMs);
      try {
        await audioRecorder.stop();
      } catch {
        // Recorder may already have stopped when reaching max duration
      }
      try {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      } catch {
        // Non-fatal
      }

      const uri = audioRecorder.uri;
      if (!uri || recordedMs < 500) {
        setError('Recording must be at least 1 second long.');
        await resetRecordingState();
        return;
      }

      const arrayBuf = await readLocalFileAsArrayBuffer(uri);
      const bytes = new Uint8Array(arrayBuf);
      const byteSize = bytes.byteLength;
      if (byteSize <= 0) {
        setError('Recorded audio file was empty. Please try again.');
        await resetRecordingState();
        return;
      }
      if (byteSize > MAX_SPARK_AUDIO_BYTES) {
        setError(
          `Recorded audio must be ${Math.round(
            MAX_SPARK_AUDIO_BYTES / (1024 * 1024)
          )} MB or smaller.`
        );
        await resetRecordingState();
        return;
      }

      let durationSeconds = Math.min(
        MAX_SPARK_AUDIO_DURATION_SECONDS,
        Number((recordedMs / 1000).toFixed(2))
      );
      try {
        const probed = await probeAudioDurationSeconds(uri);
        if (probed > 0) {
          durationSeconds = Math.min(
            MAX_SPARK_AUDIO_DURATION_SECONDS,
            Number(probed.toFixed(2))
          );
        }
      } catch {
        // Keep durationMillis estimate if probe unavailable
      }

      const recordedSamples = liveSamplesRef.current;
      const waveform =
        recordedSamples.length >= 6
          ? resampleWaveform(recordedSamples, AUDIO_WAVEFORM_BAR_COUNT)
          : bytes.length >= 64
            ? extractWaveformFromAudioBytes(bytes, AUDIO_WAVEFORM_BAR_COUNT)
            : buildFallbackAudioWaveform(uri, AUDIO_WAVEFORM_BAR_COUNT);

      liveSamplesRef.current = [];
      setLiveRecordBars([]);
      setRecordElapsedMs(0);
      setRecordPaused(false);
      setRecordMode(false);
      setPickedMedia({
        uri,
        fileName: `contribution-${Date.now()}.m4a`,
        mimeType: 'audio/mp4',
        durationSeconds,
        byteSize,
        waveform,
      });
      setMediaType('audio');
      setError(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to finish audio recording.'
      );
      await resetRecordingState();
    } finally {
      stoppingRecordRef.current = false;
      setFinalizingRecording(false);
    }
  }, [audioRecorder, recordElapsedMs, resetRecordingState]);

  useEffect(() => {
    if (!recordMode || recordPaused) return;
    const interval = setInterval(() => {
      try {
        const s = audioRecorder.getStatus();
        const elapsed = s.durationMillis || 0;
        setRecordElapsedMs(elapsed);
        if (typeof s.metering === 'number') {
          const amp = meteringDbToAmplitude(s.metering);
          const nextSamples = [...liveSamplesRef.current, amp];
          liveSamplesRef.current = nextSamples;
          setLiveRecordBars(nextSamples.slice(-AUDIO_WAVEFORM_BAR_COUNT));
        }
        if (elapsed >= MAX_SPARK_AUDIO_DURATION_SECONDS * 1000) {
          void finalizeRecording();
        }
      } catch {
        // Ignore transient status read failures
      }
    }, 120);
    return () => clearInterval(interval);
  }, [audioRecorder, finalizeRecording, recordMode, recordPaused]);

  useEffect(() => {
    if (!visible && recordMode) {
      const timer = setTimeout(() => {
        void resetRecordingState();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [recordMode, resetRecordingState, visible]);

  const handlePickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to contribute to this Spark.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.9,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];

    let byteSize = typeof asset.fileSize === 'number' ? asset.fileSize : 0;
    if (byteSize <= 0) {
      try {
        const res = await fetch(asset.uri);
        const blob = await res.blob();
        byteSize = blob.size;
      } catch {
        byteSize = 0;
      }
    }

    setPickedMedia({
      uri: asset.uri,
      fileName: asset.fileName || `contribution-${Date.now()}.jpg`,
      mimeType: asset.mimeType || 'image/jpeg',
      byteSize,
    });
    setMediaType('image');
    setError(null);
  };

  const handleRemoveMedia = () => {
    setPickedMedia(null);
    setMediaType('none');
    setError(null);
  };

  const handleStartRecording = async () => {
    if (posting || recordMode) return;
    setError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Permission required',
          'Please allow microphone access to contribute to this Spark.'
        );
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      liveSamplesRef.current = [];
      setLiveRecordBars([]);
      setRecordElapsedMs(0);
      setRecordPaused(false);
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record({ forDuration: MAX_SPARK_AUDIO_DURATION_SECONDS });
      setRecordMode(true);
    } catch (err) {
      await resetRecordingState();
      Alert.alert(
        'Recording failed',
        err instanceof Error ? err.message : 'Could not start audio recording.'
      );
    }
  };

  const handleTogglePauseRecording = () => {
    if (!recordMode || finalizingRecording) return;
    try {
      if (recordPaused) {
        audioRecorder.record();
        setRecordPaused(false);
      } else {
        audioRecorder.pause();
        setRecordPaused(true);
      }
    } catch {
      // Ignore if platform recorder cannot toggle pause
    }
  };

  const handlePublish = async () => {
    if (posting || publishingRef.current || recordMode) return;
    if (!pickedMedia) {
      setError('Select a photo or audio recording before contributing.');
      return;
    }

    publishingRef.current = true;
    setPosting(true);
    setError(null);
    setUploadProgress(0);

    try {
      const trimmedCaption = content.trim() || undefined;
      const result = statusId
        ? await createStatusSpark(
            statusId,
            {
              uri: pickedMedia.uri,
              fileName: pickedMedia.fileName,
              mimeType: pickedMedia.mimeType,
              caption: trimmedCaption,
              durationSeconds: pickedMedia.durationSeconds,
              waveform: pickedMedia.waveform,
            },
            (pct) => setUploadProgress(pct)
          )
        : await createSparkContribution(
            sparkId as string,
            {
              uri: pickedMedia.uri,
              fileName: pickedMedia.fileName,
              mimeType: pickedMedia.mimeType,
              durationSeconds: pickedMedia.durationSeconds,
              waveform: pickedMedia.waveform,
            },
            (pct) => setUploadProgress(pct)
          );

      setContent('');
      setPickedMedia(null);
      setMediaType('none');
      setUploadProgress(0);
      onClose();
      onContributed?.(result.contributionCount);
    } catch (err) {
      setUploadProgress(0);
      const message =
        err instanceof Error
          ? typeof __DEV__ !== "undefined" && __DEV__
            ? err instanceof ApiError
              ? `${err.message} (status ${err.status}${err.code ? ` · code ${err.code}` : ""})`
              : err.message
            : err.message
          : 'Could not contribute to this Spark. Please try again.';
      setError(message);
    } finally {
      publishingRef.current = false;
      setPosting(false);
    }
  };

  const isImageSpark = sparkType === 'image';
  const isAudioSpark = sparkType === 'audio';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleCloseModal}>
      <SafeAreaView edges={['bottom']} style={styles.safeArea}>
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
          <View style={styles.modalBackdrop}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={handleCloseModal}
              accessibilityRole="button"
              accessibilityLabel="Close contribution composer"
            />
            <View
              style={[
                styles.modalCard,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: theme.text }]}>
                  Contribute Spark
                </Text>
                <Pressable onPress={handleCloseModal} hitSlop={8}>
                  <SymbolView
                    name={{ ios: 'xmark', android: 'close', web: 'close' }}
                    size={20}
                    tintColor={theme.textSecondary}
                  />
                </Pressable>
              </View>

              <ScrollView
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled">
                {pickedMedia ? (
                  mediaType === 'audio' ? (
                    <View style={styles.pickedAudioWrap}>
                      <StatusAudioPlayer
                        key={pickedMedia.uri}
                        postId={`contribution:${pickedMedia.uri}`}
                        audioUrl={pickedMedia.uri}
                        localUri={pickedMedia.uri}
                        durationSeconds={pickedMedia.durationSeconds}
                        waveform={pickedMedia.waveform}
                        eagerLoad
                      />
                      <Pressable
                        onPress={handleRemoveMedia}
                        style={styles.removeAudioBtn}>
                        <X size={15} color="#FFFFFF" />
                      </Pressable>
                    </View>
                  ) : (
                    <View style={styles.pickedWrap}>
                      <Image
                        source={{ uri: pickedMedia.uri }}
                        style={styles.pickedPreview}
                        contentFit="cover"
                      />
                      <Pressable
                        onPress={handleRemoveMedia}
                        style={styles.removeImgBtn}>
                        <SymbolView
                          name={{ ios: 'xmark', android: 'close', web: 'close' }}
                          size={16}
                          tintColor="#FFFFFF"
                        />
                      </Pressable>
                    </View>
                  )
                ) : null}

                {recordMode ? (
                  <View style={styles.recordingCard}>
                    <View style={styles.recordingTopRow}>
                      <View style={styles.recordingStatusGroup}>
                        <View
                          style={[
                            styles.recordingDot,
                            {
                              backgroundColor: recordPaused
                                ? theme.textSecondary
                                : theme.error,
                            },
                          ]}
                        />
                        <Text style={[styles.recordingLabel, { color: theme.text }]}>
                          {recordPaused ? 'Paused' : 'Recording'}
                        </Text>
                      </View>
                      <Text style={[styles.recordingTimer, { color: theme.text }]}>
                        {formatAudioClock(recordElapsedMs / 1000)} /{' '}
                        {formatAudioClock(MAX_SPARK_AUDIO_DURATION_SECONDS)}
                      </Text>
                    </View>

                    <View style={styles.recordingWaveRow}>
                      {Array.from({ length: AUDIO_WAVEFORM_BAR_COUNT }).map((_, i) => {
                        const offset = AUDIO_WAVEFORM_BAR_COUNT - liveRecordBars.length;
                        const amp = i >= offset ? liveRecordBars[i - offset] : 0.14;
                        const barHeight = Math.max(5, Math.round(amp * 34));
                        return (
                          <View
                            key={i}
                            style={[
                              styles.recordingWaveBar,
                              {
                                height: barHeight,
                                backgroundColor:
                                  i >= offset ? Brand.colors.primary : theme.border,
                              },
                            ]}
                          />
                        );
                      })}
                    </View>

                    <View style={styles.recordingActionsRow}>
                      <Pressable
                        onPress={() => void resetRecordingState()}
                        disabled={finalizingRecording}
                        style={styles.recCancelBtn}>
                        <X size={16} color={theme.textSecondary} />
                        <Text style={[styles.recActionText, { color: theme.textSecondary }]}>
                          Cancel
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={handleTogglePauseRecording}
                        disabled={finalizingRecording}
                        style={styles.recPauseBtn}>
                        {recordPaused ? (
                          <Play size={16} color={theme.text} fill={theme.text} />
                        ) : (
                          <Pause size={16} color={theme.text} fill={theme.text} />
                        )}
                        <Text style={[styles.recActionText, { color: theme.text }]}>
                          {recordPaused ? 'Resume' : 'Pause'}
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={() => void finalizeRecording()}
                        disabled={finalizingRecording}
                        style={styles.recStopBtn}>
                        {finalizingRecording ? (
                          <ActivityIndicator
                            size="small"
                            color={theme.primaryForeground}
                          />
                        ) : (
                          <>
                            <Square
                              size={14}
                              color={theme.primaryForeground}
                              fill={theme.primaryForeground}
                            />
                            <Text
                              style={[
                                styles.recStopText,
                                { color: theme.primaryForeground },
                              ]}>
                              Stop
                            </Text>
                          </>
                        )}
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {!pickedMedia && !recordMode ? (
                  <>
                    <View style={styles.mediaBtnsRow}>
                      {isImageSpark ? (
                        <Pressable
                          onPress={handlePickImage}
                          style={[
                            styles.mediaBtn,
                            {
                              backgroundColor: theme.backgroundElement,
                              borderColor: theme.border,
                            },
                          ]}>
                          <SymbolView
                            name={{
                              ios: 'photo.fill',
                              android: 'image',
                              web: 'image',
                            }}
                            size={20}
                            tintColor={Brand.colors.primaryRing}
                          />
                          <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                            Upload Photo
                          </Text>
                        </Pressable>
                      ) : null}
                      {isAudioSpark ? (
                        <Pressable
                          onPress={() => void handleStartRecording()}
                          style={[
                            styles.mediaBtn,
                            {
                              backgroundColor: theme.backgroundElement,
                              borderColor: theme.border,
                            },
                          ]}>
                          <Mic size={18} color={Brand.colors.primaryRing} />
                          <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                            Record Audio
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Text style={[styles.mediaHint, { color: theme.textSecondary }]}>
                      {isImageSpark
                        ? 'Photo contributions must be images.'
                        : 'Audio contributions must be audio recordings or audio files.'}
                    </Text>
                  </>
                ) : null}

                <View
                  style={[
                    styles.composerPreview,
                    {
                      backgroundColor: theme.backgroundElement,
                      borderWidth: 1,
                      borderColor: theme.border,
                    },
                  ]}>
                  <TextInput
                    multiline
                    maxLength={MAX_SPARK_CAPTION_LENGTH}
                    placeholder="Add a caption (optional)..."
                    placeholderTextColor={theme.textSecondary}
                    value={content}
                    onChangeText={setContent}
                    style={[
                      styles.composerInput,
                      { color: theme.text },
                    ]}
                  />
                </View>

                {error ? (
                  <View style={styles.errorBanner}>
                    <Text style={[styles.errorText, { color: theme.error }]}>
                      {error}
                    </Text>
                  </View>
                ) : null}

                {uploadProgress > 0 && uploadProgress < 100 ? (
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${uploadProgress}%`,
                          backgroundColor: Brand.colors.primary,
                        },
                      ]}
                    />
                  </View>
                ) : null}

                <Pressable
                  disabled={!pickedMedia || posting || recordMode}
                  onPress={handlePublish}
                  style={[
                    styles.publishBtn,
                    {
                      backgroundColor: Brand.colors.primary,
                      opacity:
                        !pickedMedia || posting || recordMode
                          ? 0.5
                          : 1,
                    },
                  ]}>
                  {posting ? (
                    <View style={styles.publishLoading}>
                      <ActivityIndicator
                        color={theme.primaryForeground}
                        size={16}
                        style={styles.publishSpinner}
                      />
                      {uploadProgress > 0 && uploadProgress < 100 ? (
                        <Text
                          style={[
                            styles.publishText,
                            { color: theme.primaryForeground },
                          ]}>
                          {uploadProgress}%
                        </Text>
                      ) : null}
                    </View>
                  ) : (
                    <Text
                      style={[
                        styles.publishText,
                        { color: theme.primaryForeground },
                      ]}>
                      Contribute
                    </Text>
                  )}
                </Pressable>
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  modalBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    gap: 12,
    padding: 16,
    maxHeight: '90%',
  },
  modalHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 4,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  scrollContent: {
    paddingBottom: 24,
  },
  pickedWrap: {
    alignItems: 'center',
    aspectRatio: 1,
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 10,
    width: '100%',
  },
  pickedPreview: {
    height: '100%',
    width: '100%',
  },
  removeImgBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 22,
    height: 44,
    justifyContent: 'center',
    position: 'absolute',
    right: 8,
    top: 8,
    width: 44,
  },
  pickedAudioWrap: {
    position: 'relative',
    marginBottom: 10,
  },
  removeAudioBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 20,
    height: 40,
    justifyContent: 'center',
    position: 'absolute',
    right: 10,
    top: 4,
    width: 40,
    zIndex: 4,
  },
  recordingCard: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    marginBottom: 10,
    padding: 14,
  },
  recordingTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
  },
  recordingStatusGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  recordingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  recordingLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
  recordingTimer: {
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  recordingWaveRow: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
    width: '100%',
  },
  recordingWaveBar: {
    flex: 1,
    maxWidth: 4,
    minWidth: 2,
    borderRadius: 2,
  },
  recordingActionsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    width: '100%',
  },
  recCancelBtn: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  recPauseBtn: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  recStopBtn: {
    alignItems: 'center',
    backgroundColor: Brand.colors.primary,
    borderRadius: 10,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  recActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  recStopText: {
    fontSize: 12,
    fontWeight: '700',
  },
  mediaBtnsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
    width: '100%',
  },
  mediaBtn: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'column',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 16,
  },
  mediaBtnText: {
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
    textAlign: 'center',
  },
  mediaHint: {
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
  composerPreview: {
    alignItems: 'center',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 10,
    padding: 12,
  },
  composerInput: {
    flex: 1,
    fontSize: 16,
    lineHeight: 22,
    minHeight: 88,
    textAlignVertical: 'top',
  },
  errorBanner: {
    alignItems: 'center',
    backgroundColor: 'rgba(220,38,38,0.1)',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 8,
    padding: 10,
    width: '100%',
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
  progressTrack: {
    alignSelf: 'stretch',
    borderRadius: 4,
    height: 6,
    overflow: 'hidden',
    width: '100%',
  },
  progressFill: {
    height: '100%',
    borderRadius: 4,
  },
  publishBtn: {
    alignItems: 'center',
    alignSelf: 'stretch',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 14,
    width: '100%',
  },
  publishLoading: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  publishSpinner: {
    marginRight: 2,
  },
  publishText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
