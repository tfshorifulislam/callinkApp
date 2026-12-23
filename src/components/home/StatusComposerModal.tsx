import {
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { SymbolView } from 'expo-symbols';
import { Mic, Pause, Play, Square, Upload, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import {
  createAudioStatus,
  createImageStatus,
  createTextStatus,
  createVideoStatus,
  MAX_STATUS_AUDIO_BYTES,
  MAX_STATUS_AUDIO_DURATION_SECONDS,
  MAX_STATUS_VIDEO_BYTES,
  MAX_STATUS_VIDEO_DURATION_SECONDS,
} from '@/services/api/statuses.api';
import { readLocalFileAsArrayBuffer } from '@/services/api/upload-utils';
import { ApiError } from '@/services/api/client';
import { StatusVideoPlayer } from '@/components/shared/video/StatusVideoPlayer';
import {
  AUDIO_WAVEFORM_BAR_COUNT,
  buildFallbackAudioWaveform,
  extractWaveformFromAudioBytes,
  formatAudioClock,
  meteringDbToAmplitude,
  resampleWaveform,
  validateSelectedAudioFile,
} from './audio-post-helpers';
import { StatusAudioPlayer } from './StatusAudioPlayer';

const MAX_TEXT_STATUS_LENGTH = 350;
const MAX_IMAGE_CAPTION_LENGTH = 700;

type StatusComposerModalProps = {
  visible: boolean;
  onClose: () => void;
  onStatusPosted?: () => void;
  asScreen?: boolean;
};

type MediaType = 'none' | 'image' | 'video' | 'audio';

type PickedMedia = {
  uri: string;
  fileName: string;
  mimeType: string;
  durationSeconds?: number;
  byteSize?: number;
  width?: number;
  height?: number;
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

export function StatusComposerModal({
  visible,
  onClose,
  onStatusPosted,
  asScreen = false,
}: StatusComposerModalProps) {
  const theme = useTheme();
  const { session } = useAuth();
  const user = session?.user;
  const [content, setContent] = useState('');
  const [mediaType, setMediaType] = useState<MediaType>('none');
  const [pickedMedia, setPickedMedia] = useState<PickedMedia | null>(null);
  const [posting, setPosting] = useState(false);
  // Synchronous in-flight guard: `posting` state only takes effect after a
  // re-render, so two rapid Publish taps could both start an upload (each
  // issuing quota + authorize calls and tripping the authorize rate limit).
  // The ref flips immediately on the first tap and clears on completion, so
  // accidental double-taps are ignored while deliberate retries still work.
  const publishingRef = useRef(false);
  // Auto-scroll guard: while the text input is focused, keep the
  // growing input (and cursor) scrolled into view above the keyboard.
  const scrollRef = useRef<{
    scrollToEnd: (options?: { animated?: boolean }) => void;
  } | null>(null);
  const inputFocusedRef = useRef(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [preparingAudio, setPreparingAudio] = useState(false);

  const audioRecorder = useAudioRecorder(AUDIO_RECORDING_OPTIONS);
  const [recordMode, setRecordMode] = useState(false);
  const [recordPaused, setRecordPaused] = useState(false);
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const [liveRecordBars, setLiveRecordBars] = useState<number[]>([]);
  const [finalizingRecording, setFinalizingRecording] = useState(false);
  const liveSamplesRef = useRef<number[]>([]);
  const stoppingRecordRef = useRef(false);

  const maxChars =
    pickedMedia || recordMode ? MAX_IMAGE_CAPTION_LENGTH : MAX_TEXT_STATUS_LENGTH;

  const composerPlaceholderColor = theme.textSecondary;
  const composerTextColor = theme.text;

  const handlePickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to post an Image Status.'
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
      fileName: asset.fileName || `status-${Date.now()}.jpg`,
      mimeType: asset.mimeType || 'image/jpeg',
      byteSize,
    });
    setMediaType('image');
    setError(null);
  };

  const handlePickVideo = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to post a Video Status.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      videoMaxDuration: MAX_STATUS_VIDEO_DURATION_SECONDS,
      allowsEditing: false,
      // Transcode to H.264 so the picked video is compressed client-side
      // and can fit within the 25 MB status video limit while keeping
      // acceptable visual quality.
      videoExportPreset: ImagePicker.VideoExportPreset.MediumQuality,
      preferredAssetRepresentationMode:
        ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
      shouldDownloadFromNetwork: true,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];

    const durationSeconds =
      typeof asset.duration === 'number' && asset.duration > 0
        ? asset.duration / 1000
        : 0;
    if (durationSeconds <= 0) {
      Alert.alert('Invalid video', 'Could not determine video duration.');
      return;
    }
    if (durationSeconds > MAX_STATUS_VIDEO_DURATION_SECONDS) {
      Alert.alert(
        'Video too long',
        `Status videos must be ${MAX_STATUS_VIDEO_DURATION_SECONDS} seconds or shorter.`
      );
      return;
    }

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
    if (byteSize <= 0) {
      Alert.alert('Invalid video', 'Could not determine video file size.');
      return;
    }
    if (byteSize > MAX_STATUS_VIDEO_BYTES) {
      Alert.alert(
        'File too large',
        `Status videos must be ${MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB or smaller.`
      );
      return;
    }

    setPickedMedia({
      uri: asset.uri,
      fileName: asset.fileName || `status-${Date.now()}.mp4`,
      mimeType: asset.mimeType || 'video/mp4',
      durationSeconds,
      byteSize,
      width: asset.width || undefined,
      height: asset.height || undefined,
    });
    setMediaType('video');
    setError(null);
  };

  const handleRemoveMedia = () => {
    setPickedMedia(null);
    setMediaType('none');
    setError(null);
  };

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
    if (posting) return;
    const hasDraft =
      content.trim().length > 0 || Boolean(pickedMedia) || recordMode;
    if (asScreen && hasDraft) {
      Alert.alert(
        'Discard post?',
        'You have unsaved changes. Are you sure you want to leave?',
        [
          { text: 'Keep editing', style: 'cancel' },
          {
            text: 'Discard',
            style: 'destructive',
            onPress: () => {
              void resetRecordingState();
              onClose();
            },
          },
        ]
      );
      return;
    }
    void resetRecordingState();
    onClose();
  }, [asScreen, content, onClose, pickedMedia, posting, recordMode, resetRecordingState]);

  useEffect(() => {
    if (!asScreen || !visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleCloseModal();
      return true;
    });
    return () => sub.remove();
  }, [asScreen, handleCloseModal, visible]);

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
      if (byteSize > MAX_STATUS_AUDIO_BYTES) {
        setError(
          `Recorded audio must be ${Math.round(MAX_STATUS_AUDIO_BYTES / (1024 * 1024))} MB or smaller.`
        );
        await resetRecordingState();
        return;
      }

      let durationSeconds = Math.min(
        MAX_STATUS_AUDIO_DURATION_SECONDS,
        Number((recordedMs / 1000).toFixed(2))
      );
      try {
        const probed = await probeAudioDurationSeconds(uri);
        if (probed > 0) {
          durationSeconds = Math.min(
            MAX_STATUS_AUDIO_DURATION_SECONDS,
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
        fileName: `recording-${Date.now()}.m4a`,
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
        if (elapsed >= MAX_STATUS_AUDIO_DURATION_SECONDS * 1000) {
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

  const handlePickAudio = async () => {
    if (preparingAudio || posting || recordMode) return;
    setPreparingAudio(true);
    setError(null);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['audio/*'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];

      const arrayBuf = await readLocalFileAsArrayBuffer(asset.uri);
      const bytes = new Uint8Array(arrayBuf);
      const byteSize =
        typeof asset.size === 'number' && asset.size > 0
          ? asset.size
          : bytes.byteLength;

      const validation = validateSelectedAudioFile({
        fileName: asset.name,
        mimeType: asset.mimeType,
        byteSize,
      });
      if (!validation.ok) {
        Alert.alert('Invalid audio', validation.message);
        return;
      }

      const durationSeconds = await probeAudioDurationSeconds(asset.uri);
      if (durationSeconds <= 0) {
        Alert.alert('Invalid audio', 'Could not determine audio duration.');
        return;
      }
      if (durationSeconds > MAX_STATUS_AUDIO_DURATION_SECONDS) {
        Alert.alert(
          'Audio too long',
          `Audio posts must be ${MAX_STATUS_AUDIO_DURATION_SECONDS} seconds or shorter.`
        );
        return;
      }

      const waveform = extractWaveformFromAudioBytes(bytes, AUDIO_WAVEFORM_BAR_COUNT);
      setPickedMedia({
        uri: asset.uri,
        fileName: validation.fileName,
        mimeType: validation.mimeType,
        durationSeconds: Number(durationSeconds.toFixed(2)),
        byteSize,
        waveform,
      });
      setMediaType('audio');
      setError(null);
    } catch (err) {
      Alert.alert(
        'Audio selection failed',
        err instanceof Error ? err.message : 'Could not load the selected audio file.'
      );
    } finally {
      setPreparingAudio(false);
    }
  };

  const handleStartRecording = async () => {
    if (preparingAudio || posting || recordMode) return;
    setError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert(
          'Permission required',
          'Please allow microphone access to record an Audio Status.'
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
      audioRecorder.record({ forDuration: MAX_STATUS_AUDIO_DURATION_SECONDS });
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
    const trimmed = content.trim();
    if (posting || publishingRef.current || recordMode || preparingAudio) return;
    if (!trimmed && !pickedMedia) {
      setError('Please enter some text or select media before publishing.');
      return;
    }
    // Media posts always require a caption.
    if (pickedMedia && !trimmed) {
      setError('A caption is required for photo, video, and audio posts.');
      return;
    }

    publishingRef.current = true;
    setPosting(true);
    setError(null);
    setUploadProgress(0);

    try {
      if (mediaType === 'image' && pickedMedia) {
        await createImageStatus(
          {
            uri: pickedMedia.uri,
            fileName: pickedMedia.fileName,
            mimeType: pickedMedia.mimeType,
            caption: trimmed,
          },
          (pct) => setUploadProgress(pct)
        );
      } else if (mediaType === 'video' && pickedMedia) {
        await createVideoStatus(
          {
            uri: pickedMedia.uri,
            fileName: pickedMedia.fileName,
            mimeType: pickedMedia.mimeType,
            byteSize: pickedMedia.byteSize ?? 0,
            durationSeconds: pickedMedia.durationSeconds ?? 0,
            width: pickedMedia.width,
            height: pickedMedia.height,
            caption: trimmed,
          },
          (pct) => setUploadProgress(pct)
        );
      } else if (mediaType === 'audio' && pickedMedia) {
        await createAudioStatus(
          {
            uri: pickedMedia.uri,
            fileName: pickedMedia.fileName,
            mimeType: pickedMedia.mimeType,
            byteSize: pickedMedia.byteSize ?? 0,
            durationSeconds: pickedMedia.durationSeconds ?? 0,
            caption: trimmed,
            waveform: pickedMedia.waveform,
          },
          (pct) => setUploadProgress(pct)
        );
      } else {
        await createTextStatus({
          textContent: trimmed,
        });
      }

      setContent('');
      setPickedMedia(null);
      setMediaType('none');
      setUploadProgress(0);
      onClose();
      onStatusPosted?.();
    } catch (err) {
      setUploadProgress(0);
      if (err instanceof ApiError && err.code === 'DAILY_POST_LIMIT_REACHED') {
        Alert.alert(
          'Daily Post Limit Reached',
          err.message || "Today's post limit reached",
          [{ text: 'OK', style: 'cancel' }]
        );
        return;
      }
      setError(
        err instanceof Error ? err.message : 'Could not publish status. Please try again.'
      );
    } finally {
      publishingRef.current = false;
      setPosting(false);
    }
  };

  const canPublish =
    (Boolean(content.trim()) || Boolean(pickedMedia)) &&
    !posting &&
    !recordMode &&
    !preparingAudio;

  if (asScreen) {
    const authorDisplayName = user?.name?.trim() || 'You';
    return (
      <SafeAreaView
        style={[styles.screenRoot, { backgroundColor: theme.background }]}
        edges={['top', 'bottom']}>
        <View
          style={[
            styles.screenHeader,
            { borderBottomColor: theme.border },
          ]}>
          <Pressable
            onPress={handleCloseModal}
            hitSlop={10}
            style={styles.screenHeaderBack}
            accessibilityRole="button"
            accessibilityLabel="Cancel post">
            <X size={22} color={theme.text} />
            <Text style={[styles.screenTitle, { color: theme.text }]}>
              New post
            </Text>
          </Pressable>

          <Pressable
            disabled={!canPublish}
            onPress={handlePublish}
            accessibilityRole="button"
            accessibilityLabel="Post"
            style={[
              styles.screenPostBtn,
              {
                backgroundColor: Brand.colors.primary,
                opacity: canPublish ? 1 : 0.4,
              },
            ]}>
            {posting ? (
              <View style={styles.publishLoading}>
                <ActivityIndicator
                  color={Brand.colors.primaryForeground}
                  size={14}
                />
                {uploadProgress > 0 && uploadProgress < 100 ? (
                  <Text style={styles.screenPostBtnText}>{uploadProgress}%</Text>
                ) : null}
              </View>
            ) : (
              <Text style={styles.screenPostBtnText}>Post</Text>
            )}
          </Pressable>
        </View>

        <KeyboardAvoidingView
          style={styles.screenFlex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView
            ref={(node) => {
              scrollRef.current = node;
            }}
            contentContainerStyle={styles.screenScrollContent}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => {
              if (inputFocusedRef.current) {
                scrollRef.current?.scrollToEnd({ animated: true });
              }
            }}>
            <View style={styles.threadRow}>
              <View style={styles.threadAvatarCol}>
                <AvatarBadge
                  uri={user?.avatarUrl ?? null}
                  name={authorDisplayName}
                  size={40}
                />
                <View
                  style={[styles.threadLine, { backgroundColor: theme.border }]}
                />
              </View>

              <View style={styles.threadBodyCol}>
                <Text style={[styles.threadAuthorName, { color: theme.text }]}>
                  {authorDisplayName}
                </Text>

                <TextInput
                  multiline
                  autoFocus
                  maxLength={maxChars}
                  placeholder={
                    pickedMedia
                      ? 'Add a caption (required)...'
                      : "What's new?"
                  }
                  placeholderTextColor={composerPlaceholderColor}
                  cursorColor={Brand.colors.primary}
                  selectionColor={Brand.colors.primary}
                  value={content}
                  onChangeText={setContent}
                  onFocus={() => {
                    inputFocusedRef.current = true;
                  }}
                  onBlur={() => {
                    inputFocusedRef.current = false;
                  }}
                  style={[
                    styles.screenInput,
                    {
                      color: composerTextColor,
                      minHeight: pickedMedia ? 48 : 88,
                    },
                  ]}
                />

                {pickedMedia ? (
                  mediaType === 'audio' ? (
                    <View style={styles.pickedAudioWrap}>
                      <StatusAudioPlayer
                        key={pickedMedia.uri}
                        postId={`composer:${pickedMedia.uri}`}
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
                      {mediaType === 'video' ? (
                        <StatusVideoPlayer
                          uri={pickedMedia.uri}
                          style={styles.pickedPreview}
                          loop
                        />
                      ) : (
                        <Image
                          source={{ uri: pickedMedia.uri }}
                          style={styles.pickedPreview}
                          contentFit="cover"
                        />
                      )}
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
                  <View
                    style={[
                      styles.recordingCard,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <View style={styles.recordingTopRow}>
                      <View style={styles.recordingStatusGroup}>
                        <View
                          style={[
                            styles.recordingDot,
                            recordPaused ? styles.recordingDotPaused : null,
                          ]}
                        />
                        <Text style={[styles.recordingLabel, { color: theme.text }]}>
                          {recordPaused ? 'Paused' : 'Recording'}
                        </Text>
                      </View>
                      <Text style={[styles.recordingTimer, { color: theme.text }]}>
                        {formatAudioClock(recordElapsedMs / 1000)} /{' '}
                        {formatAudioClock(MAX_STATUS_AUDIO_DURATION_SECONDS)}
                      </Text>
                    </View>

                    <View style={styles.recordingWaveRow}>
                      {Array.from({ length: AUDIO_WAVEFORM_BAR_COUNT }).map((_, i) => {
                        const offset =
                          AUDIO_WAVEFORM_BAR_COUNT - liveRecordBars.length;
                        const amp =
                          i >= offset ? liveRecordBars[i - offset] : 0.14;
                        const barHeight = Math.max(5, Math.round(amp * 34));
                        return (
                          <View
                            key={i}
                            style={[
                              styles.recordingWaveBar,
                              {
                                height: barHeight,
                                backgroundColor:
                                  i >= offset
                                    ? Brand.colors.primary
                                    : theme.border,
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
                        style={[styles.recCancelBtn, { borderColor: theme.border }]}>
                        <X size={16} color={theme.textSecondary} />
                        <Text
                          style={[
                            styles.recActionText,
                            { color: theme.textSecondary },
                          ]}>
                          Cancel
                        </Text>
                      </Pressable>

                      <Pressable
                        onPress={handleTogglePauseRecording}
                        disabled={finalizingRecording}
                        style={[styles.recPauseBtn, { borderColor: theme.border }]}>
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
                            color={Brand.colors.primaryForeground}
                          />
                        ) : (
                          <>
                            <Square
                              size={14}
                              color={Brand.colors.primaryForeground}
                              fill={Brand.colors.primaryForeground}
                            />
                            <Text style={styles.recStopText}>Stop</Text>
                          </>
                        )}
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {!pickedMedia && !recordMode ? (
                  <View style={styles.screenToolbar}>
                    <Pressable
                      onPress={handlePickImage}
                      hitSlop={8}
                      style={[
                        styles.screenToolBtn,
                        { backgroundColor: theme.backgroundElement },
                      ]}>
                      <SymbolView
                        name={{ ios: 'photo.fill', android: 'image', web: 'image' }}
                        size={18}
                        tintColor={theme.textSecondary}
                      />
                      <Text
                        style={[
                          styles.screenToolText,
                          { color: theme.textSecondary },
                        ]}>
                        Photo
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={handlePickVideo}
                      hitSlop={8}
                      style={[
                        styles.screenToolBtn,
                        { backgroundColor: theme.backgroundElement },
                      ]}>
                      <SymbolView
                        name={{
                          ios: 'video.fill',
                          android: 'videocam',
                          web: 'videocam',
                        }}
                        size={18}
                        tintColor={theme.textSecondary}
                      />
                      <Text
                        style={[
                          styles.screenToolText,
                          { color: theme.textSecondary },
                        ]}>
                        Video
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => void handlePickAudio()}
                      disabled={preparingAudio}
                      hitSlop={8}
                      style={[
                        styles.screenToolBtn,
                        { backgroundColor: theme.backgroundElement },
                      ]}>
                      {preparingAudio ? (
                        <ActivityIndicator
                          size={15}
                          color={theme.textSecondary}
                        />
                      ) : (
                        <Upload size={16} color={theme.textSecondary} />
                      )}
                      <Text
                        style={[
                          styles.screenToolText,
                          { color: theme.textSecondary },
                        ]}>
                        Audio
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => void handleStartRecording()}
                      disabled={preparingAudio}
                      hitSlop={8}
                      style={[
                        styles.screenToolBtn,
                        { backgroundColor: theme.backgroundElement },
                      ]}>
                      <Mic size={16} color={theme.textSecondary} />
                      <Text
                        style={[
                          styles.screenToolText,
                          { color: theme.textSecondary },
                        ]}>
                        Record
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {error ? (
                  <View style={styles.errorBanner}>
                    <Text style={[styles.errorText, { color: theme.error }]}>
                      {error}
                    </Text>
                  </View>
                ) : null}

                {uploadProgress > 0 && uploadProgress < 100 ? (
                  <View
                    style={[
                      styles.progressTrack,
                      { backgroundColor: theme.backgroundElement },
                    ]}>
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
              </View>
            </View>

            <View style={styles.screenFooterMeta}>
              <Text style={[styles.videoLimitHint, { color: theme.textSecondary }]}>
                Videos up to {MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB · Audio
                up to {MAX_STATUS_AUDIO_BYTES / (1024 * 1024)} MB
              </Text>
              <Text style={[styles.charCounter, { color: theme.textSecondary }]}>
                {content.length} / {maxChars}
              </Text>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleCloseModal}>
      {/* Single keyboard-avoiding container: lifts the bottom-sheet
          card above the keyboard on both platforms (the Android
          Modal window does not resize with adjustResize, so
          Android needs the padding behavior too), and restores the
          normal layout when the keyboard closes. */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={styles.modalBackdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleCloseModal}
          accessibilityRole="button"
          accessibilityLabel="Close composer"
        />
        <View
          style={[
            styles.modalCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              New Status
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
            ref={(node) => {
              scrollRef.current = node;
            }}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => {
              if (inputFocusedRef.current) {
                scrollRef.current?.scrollToEnd({ animated: true });
              }
            }}>
            {/* Media preview */}
            {pickedMedia ? (
              mediaType === 'audio' ? (
                <View style={styles.pickedAudioWrap}>
                  <StatusAudioPlayer
                    key={pickedMedia.uri}
                    postId={`composer:${pickedMedia.uri}`}
                    audioUrl={pickedMedia.uri}
                    localUri={pickedMedia.uri}
                    durationSeconds={pickedMedia.durationSeconds}
                    waveform={pickedMedia.waveform}
                    eagerLoad
                  />
                  <Pressable onPress={handleRemoveMedia} style={styles.removeAudioBtn}>
                    <X size={15} color="#FFFFFF" />
                  </Pressable>
                </View>
              ) : (
                <View style={styles.pickedWrap}>
                  {mediaType === 'video' ? (
                    <StatusVideoPlayer
                      uri={pickedMedia.uri}
                      style={styles.pickedPreview}
                      loop
                    />
                  ) : (
                    <Image
                      source={{ uri: pickedMedia.uri }}
                      style={styles.pickedPreview}
                      contentFit="cover"
                    />
                  )}
                  <Pressable onPress={handleRemoveMedia} style={styles.removeImgBtn}>
                    <SymbolView
                      name={{ ios: 'xmark', android: 'close', web: 'close' }}
                      size={16}
                      tintColor="#FFFFFF"
                    />
                  </Pressable>
                </View>
              )
            ) : null}

            {/* Live microphone recorder */}
            {recordMode ? (
              <View
                style={[
                  styles.recordingCard,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                ]}>
                <View style={styles.recordingTopRow}>
                  <View style={styles.recordingStatusGroup}>
                    <View
                      style={[
                        styles.recordingDot,
                        recordPaused ? styles.recordingDotPaused : null,
                      ]}
                    />
                    <Text style={[styles.recordingLabel, { color: theme.text }]}>
                      {recordPaused ? 'Paused' : 'Recording'}
                    </Text>
                  </View>
                  <Text style={[styles.recordingTimer, { color: theme.text }]}>
                    {formatAudioClock(recordElapsedMs / 1000)} /{' '}
                    {formatAudioClock(MAX_STATUS_AUDIO_DURATION_SECONDS)}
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
                    style={[styles.recCancelBtn, { borderColor: theme.border }]}>
                    <X size={16} color={theme.textSecondary} />
                    <Text style={[styles.recActionText, { color: theme.textSecondary }]}>
                      Cancel
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={handleTogglePauseRecording}
                    disabled={finalizingRecording}
                    style={[styles.recPauseBtn, { borderColor: theme.border }]}>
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
                        color={Brand.colors.primaryForeground}
                      />
                    ) : (
                      <>
                        <Square
                          size={14}
                          color={Brand.colors.primaryForeground}
                          fill={Brand.colors.primaryForeground}
                        />
                        <Text style={styles.recStopText}>Stop</Text>
                      </>
                    )}
                  </Pressable>
                </View>
              </View>
            ) : null}

            {/* Media picker buttons */}
            {!pickedMedia && !recordMode ? (
              <>
                <View style={styles.mediaBtnsGrid}>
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
                      size={18}
                      tintColor={Brand.colors.primaryRing}
                    />
                    <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                      Photo
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={handlePickVideo}
                    style={[
                      styles.mediaBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <SymbolView
                      name={{
                        ios: 'video.fill',
                        android: 'videocam',
                        web: 'videocam',
                      }}
                      size={18}
                      tintColor={Brand.colors.primaryRing}
                    />
                    <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                      Video
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => void handlePickAudio()}
                    disabled={preparingAudio}
                    style={[
                      styles.mediaBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    {preparingAudio ? (
                      <ActivityIndicator size={16} color={Brand.colors.primaryRing} />
                    ) : (
                      <Upload size={17} color={Brand.colors.primaryRing} />
                    )}
                    <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                      Upload Audio
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => void handleStartRecording()}
                    disabled={preparingAudio}
                    style={[
                      styles.mediaBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <Mic size={17} color={Brand.colors.primaryRing} />
                    <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                      Record Audio
                    </Text>
                  </Pressable>
                </View>
                <Text
                  style={[styles.videoLimitHint, { color: theme.textSecondary }]}>
                  Videos up to {MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB (30s) ·
                  Audio up to {MAX_STATUS_AUDIO_BYTES / (1024 * 1024)} MB (3m).
                </Text>
              </>
            ) : null}

            {/* Text input (shown for text status, or caption for media) */}
            <View
              style={[
                styles.composerPreview,
                pickedMedia && { backgroundColor: theme.backgroundElement },
              ]}>
              <TextInput
                multiline
                maxLength={maxChars}
                placeholder={
                  pickedMedia
                    ? 'Add a caption (required)...'
                    : "Share what's on your mind..."
                }
                placeholderTextColor={composerPlaceholderColor}
                cursorColor={Brand.colors.primary}
                selectionColor={Brand.colors.primary}
                value={content}
                onChangeText={setContent}
                onFocus={() => {
                  inputFocusedRef.current = true;
                }}
                onBlur={() => {
                  inputFocusedRef.current = false;
                }}
                style={[
                  styles.composerInput,
                  {
                    color: composerTextColor,
                    minHeight: pickedMedia ? 54 : 140,
                  },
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
              <View style={[styles.progressTrack, { backgroundColor: theme.backgroundElement }]}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${uploadProgress}%`, backgroundColor: Brand.colors.primary },
                  ]}
                />
              </View>
            ) : null}

            <Pressable
              disabled={(!content.trim() && !pickedMedia) || posting || recordMode || preparingAudio}
              onPress={handlePublish}
              style={[
                styles.publishBtn,
                {
                  backgroundColor: Brand.colors.primary,
                  opacity:
                    (!content.trim() && !pickedMedia) || posting || recordMode || preparingAudio
                      ? 0.5
                      : 1,
                },
              ]}>
              {posting ? (
                <View style={styles.publishLoading}>
                  <ActivityIndicator
                    color={Brand.colors.primaryForeground}
                    size={16}
                    style={styles.publishSpinner}
                  />
                  {uploadProgress > 0 && uploadProgress < 100 ? (
                    <Text style={styles.publishText}>{uploadProgress}%</Text>
                  ) : null}
                </View>
              ) : (
                <Text style={styles.publishText}>Publish</Text>
              )}
            </Pressable>

            <Text style={[styles.charCounter, { color: theme.textSecondary }]}>
              {content.length} / {maxChars}
            </Text>
          </ScrollView>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    gap: 12,
    padding: 16,
    maxHeight: '85%',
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
    paddingBottom: 20,
  },
  pickedWrap: {
    borderRadius: 14,
    height: 200,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 10,
  },
  pickedPreview: {
    backgroundColor: '#000000',
    height: '100%',
    width: '100%',
  },
  removeImgBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 999,
    height: 28,
    justifyContent: 'center',
    position: 'absolute',
    right: 8,
    top: 8,
    width: 28,
  },
  pickedAudioWrap: {
    position: 'relative',
    marginBottom: 10,
  },
  removeAudioBtn: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 999,
    height: 26,
    justifyContent: 'center',
    position: 'absolute',
    right: 10,
    top: 4,
    width: 26,
    zIndex: 4,
  },
  recordingCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
    marginBottom: 10,
  },
  recordingTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  recordingStatusGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recordingDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#EF4444',
  },
  recordingDotPaused: {
    backgroundColor: '#94A3B8',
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
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 2,
  },
  recordingWaveBar: {
    flex: 1,
    maxWidth: 4,
    minWidth: 2,
    borderRadius: 2,
  },
  recordingActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  recCancelBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
  },
  recPauseBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 9,
  },
  recStopBtn: {
    flex: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    backgroundColor: Brand.colors.primary,
    paddingVertical: 9,
  },
  recActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  recStopText: {
    fontSize: 12,
    fontWeight: '700',
    color: Brand.colors.primaryForeground,
  },
  mediaBtnsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  mediaBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 10,
    width: '48.5%',
  },
  mediaBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  videoLimitHint: {
    fontSize: 11,
    marginBottom: 10,
    marginTop: -2,
  },
  composerPreview: {
    borderRadius: 14,
    minHeight: 140,
    padding: 14,
  },
  composerInput: {
    fontSize: 15,
    fontWeight: '600',
    textAlignVertical: 'top',
  },
  errorBanner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 8,
    backgroundColor: 'rgba(220, 38, 38, 0.1)',
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(220, 38, 38, 0.3)',
  },
  errorText: {
    fontSize: 12,
    fontWeight: '600',
  },
  progressTrack: {
    borderRadius: 999,
    height: 4,
    overflow: 'hidden',
    width: '100%',
    marginTop: 8,
  },
  progressFill: { height: '100%' },
  publishBtn: {
    alignItems: 'center',
    borderRadius: 10,
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  publishLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  publishSpinner: {
    marginLeft: 0,
  },
  publishText: {
    color: Brand.colors.primaryForeground,
    fontSize: 13,
    fontWeight: '700',
  },
  charCounter: {
    fontSize: 11,
    alignSelf: 'flex-end',
    marginTop: 4,
  },
  screenRoot: {
    flex: 1,
  },
  screenFlex: {
    flex: 1,
  },
  screenHeader: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  screenHeaderBack: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  screenTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  screenPostBtn: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    minWidth: 68,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  screenPostBtnText: {
    color: Brand.colors.primaryForeground,
    fontSize: 14,
    fontWeight: '700',
  },
  screenScrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    padding: 16,
  },
  threadRow: {
    flexDirection: 'row',
    gap: 12,
  },
  threadAvatarCol: {
    alignItems: 'center',
    width: 40,
  },
  threadLine: {
    borderRadius: 1,
    flex: 1,
    marginTop: 8,
    minHeight: 24,
    width: 2,
  },
  threadBodyCol: {
    flex: 1,
    paddingBottom: 8,
  },
  threadAuthorName: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 2,
  },
  screenInput: {
    fontSize: 15,
    lineHeight: 21,
    paddingTop: 4,
    paddingBottom: 10,
    textAlignVertical: 'top',
  },
  screenToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 8,
  },
  screenToolBtn: {
    alignItems: 'center',
    borderRadius: 999,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  screenToolText: {
    fontSize: 13,
    fontWeight: '600',
  },
  screenFooterMeta: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 16,
  },
});
