import {
  createAudioPlayer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import type { VideoThumbnail } from 'expo-video';
import { useIsFocused, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { BarChart2, ChevronRight, Mic, Upload, X } from 'lucide-react-native';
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

import { PollComposerSection } from '@/components/home/PollComposerSection';
import {
  StatusAudioRecorderCard,
  StatusPickedMediaPreview,
} from '@/components/home/StatusComposerPreview';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { MentionSuggestionsList } from '@/components/shared/MentionSuggestionsList';
import { useMentionAutocomplete } from '@/hooks/use-mention-autocomplete';
import { Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import {
  createAudioStatus,
  createImageStatus,
  createTextStatus,
  createVideoStatus,
  MAX_STATUS_AUDIO_BYTES,
  MAX_STATUS_AUDIO_DURATION_SECONDS,
  MAX_STATUS_IMAGE_BYTES,
  MAX_STATUS_VIDEO_BYTES,
  MAX_STATUS_VIDEO_DURATION_SECONDS,
} from '@/services/api/statuses.api';
import { readLocalFileAsArrayBuffer } from '@/services/api/upload-utils';
import {
  createPoll,
  MAX_POLL_OPTIONS,
  MAX_POLL_OPTION_LENGTH,
  MAX_POLL_QUESTION_LENGTH,
  MIN_POLL_OPTIONS,
} from '@/services/api/polls.api';
import type { PollDurationHours, SpaceSummary } from '@/types/chat';
import { setPendingSpacePickerCallback } from '@/services/spaces/space-picker-bus';
import { ApiError } from '@/services/api/client';
import {
  compressAndSaveVideoThumbnail,
  deleteTempThumbnailFile,
  type SavedVideoThumbnail,
} from '@/services/media/video-meta';
import { deleteTempAudioFile } from '@/services/chat/audio-lifecycle';
import {
  AUDIO_WAVEFORM_BAR_COUNT,
  buildFallbackAudioWaveform,
  extractWaveformFromAudioBytes,
  meteringDbToAmplitude,
  resampleWaveform,
  validateSelectedAudioFile,
} from './audio-post-helpers';

const MAX_TEXT_STATUS_LENGTH = 500;
const MAX_IMAGE_CAPTION_LENGTH = 500;

type StatusComposerModalProps = {
  visible: boolean;
  onClose: () => void;
  onStatusPosted?: () => void;
  asScreen?: boolean;
  initialSpace?: SpaceSummary | null;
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
  initialSpace = null,
}: StatusComposerModalProps) {
  const router = useRouter();
  const isFocused = useIsFocused();
  const theme = useTheme();
  const { session } = useAuth();
  const user = session?.user;
  const [content, setContent] = useState('');
  const [selectedSpace, setSelectedSpace] = useState<SpaceSummary | null>(
    initialSpace ?? null
  );
  const [mediaType, setMediaType] = useState<MediaType>('none');
  const [pickedMedia, setPickedMedia] = useState<PickedMedia | null>(null);
  const [videoThumbnailUri, setVideoThumbnailUri] = useState<string | null>(null);
  const pickedVideoUriRef = useRef<string | null>(null);
  const thumbResultRef = useRef<{
    uri: string;
    saved: SavedVideoThumbnail | null;
  } | null>(null);
  const thumbWaiterRef = useRef<{
    uri: string;
    promise: Promise<SavedVideoThumbnail | null>;
    resolve: (value: SavedVideoThumbnail | null) => void;
  } | null>(null);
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
  const [pollMode, setPollMode] = useState(false);
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollDurationHours, setPollDurationHours] =
    useState<PollDurationHours>(24);
  const [pollPreview, setPollPreview] = useState(false);

  const audioRecorder = useAudioRecorder(AUDIO_RECORDING_OPTIONS);
  const [recordMode, setRecordMode] = useState(false);
  const [recordPaused, setRecordPaused] = useState(false);
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);
  const [liveRecordBars, setLiveRecordBars] = useState<number[]>([]);
  const [finalizingRecording, setFinalizingRecording] = useState(false);
  const liveSamplesRef = useRef<number[]>([]);
  const stoppingRecordRef = useRef(false);
  const startingRecordingRef = useRef(false);
  const recordedAudioUriRef = useRef<string | null>(null);

  const maxChars = pollMode
    ? MAX_POLL_QUESTION_LENGTH
    : pickedMedia || recordMode
      ? MAX_IMAGE_CAPTION_LENGTH
      : MAX_TEXT_STATUS_LENGTH;

  const { suggestions: mentionSuggestions, selectMention } =
    useMentionAutocomplete(content, setContent, { maxLength: maxChars });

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
      quality: 1,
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

    if (byteSize > MAX_STATUS_IMAGE_BYTES) {
      Alert.alert(
        'Image too large',
        `Images must be ${Math.round(MAX_STATUS_IMAGE_BYTES / (1024 * 1024))} MB or smaller.`
      );
      return;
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

    if (videoThumbnailUri) {
      deleteTempThumbnailFile(videoThumbnailUri);
      setVideoThumbnailUri(null);
    }
    pickedVideoUriRef.current = asset.uri;
    thumbResultRef.current = null;
    let resolveThumb!: (value: SavedVideoThumbnail | null) => void;
    const promise = new Promise<SavedVideoThumbnail | null>((resolve) => {
      resolveThumb = resolve;
    });
    thumbWaiterRef.current = {
      uri: asset.uri,
      promise,
      resolve: resolveThumb,
    };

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

  const handleVideoThumbnailCaptured = useCallback(
    (thumbnail: VideoThumbnail, sourceUri: string) => {
      void (async () => {
        let saved: SavedVideoThumbnail | null = null;
        try {
          saved = await compressAndSaveVideoThumbnail(thumbnail);
        } finally {
          try {
            thumbnail.release();
          } catch {
            // Ignore native Thumbnail release errors
          }
        }
        if (pickedVideoUriRef.current !== sourceUri) {
          deleteTempThumbnailFile(saved?.uri);
          return;
        }
        thumbResultRef.current = { uri: sourceUri, saved };
        if (saved?.uri) {
          setVideoThumbnailUri(saved.uri);
        }
        if (thumbWaiterRef.current?.uri === sourceUri) {
          thumbWaiterRef.current.resolve(saved);
        }
      })();
    },
    []
  );

  const handleVideoThumbnailFailed = useCallback((sourceUri: string) => {
    if (pickedVideoUriRef.current !== sourceUri) return;
    thumbResultRef.current = { uri: sourceUri, saved: null };
    if (thumbWaiterRef.current?.uri === sourceUri) {
      thumbWaiterRef.current.resolve(null);
    }
  }, []);

  const handleRemoveMedia = () => {
    pickedVideoUriRef.current = null;
    if (thumbWaiterRef.current) {
      thumbWaiterRef.current.resolve(null);
      thumbWaiterRef.current = null;
    }
    if (thumbResultRef.current?.saved?.uri) {
      deleteTempThumbnailFile(thumbResultRef.current.saved.uri);
    }
    thumbResultRef.current = null;
    if (videoThumbnailUri) {
      deleteTempThumbnailFile(videoThumbnailUri);
      setVideoThumbnailUri(null);
    }
    if (recordedAudioUriRef.current) {
      deleteTempAudioFile(recordedAudioUriRef.current);
      recordedAudioUriRef.current = null;
    }
    setPickedMedia(null);
    setMediaType('none');
    setError(null);
  };

  const resetRecordingState = useCallback(async () => {
    startingRecordingRef.current = false;
    let uriToDelete: string | null = null;
    try {
      const current = audioRecorder.getStatus();
      uriToDelete = audioRecorder.uri ?? null;
      if (current.isRecording) {
        await audioRecorder.stop();
        uriToDelete = audioRecorder.uri ?? uriToDelete;
      }
    } catch {
      // Ignore if recorder wasn't active
    }
    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch {
      // Non-fatal
    }
    if (uriToDelete) {
      deleteTempAudioFile(uriToDelete);
    }
    liveSamplesRef.current = [];
    setLiveRecordBars([]);
    setRecordElapsedMs(0);
    setRecordPaused(false);
    setRecordMode(false);
  }, [audioRecorder]);

  useEffect(() => {
    return () => {
      startingRecordingRef.current = false;
      let uriToDelete: string | null = null;
      try {
        uriToDelete = audioRecorder.uri ?? null;
        if (audioRecorder.getStatus().isRecording) {
          void audioRecorder.stop().catch(() => {});
        }
      } catch {
        // Ignore if already released
      }
      void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
      if (uriToDelete) {
        deleteTempAudioFile(uriToDelete);
      }
      if (recordedAudioUriRef.current) {
        deleteTempAudioFile(recordedAudioUriRef.current);
        recordedAudioUriRef.current = null;
      }
    };
  }, [audioRecorder]);

  const handleCloseModal = useCallback(() => {
    if (posting) return;
    const hasPollDraft =
      pollMode && pollOptions.some((o) => o.trim().length > 0);
    const hasDraft =
      content.trim().length > 0 ||
      Boolean(pickedMedia) ||
      recordMode ||
      hasPollDraft;
    const resetPollDraft = () => {
      setPollMode(false);
      setPollOptions(['', '']);
      setPollDurationHours(24);
      setPollPreview(false);
    };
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
              pickedVideoUriRef.current = null;
              if (thumbWaiterRef.current) {
                thumbWaiterRef.current.resolve(null);
                thumbWaiterRef.current = null;
              }
              deleteTempThumbnailFile(thumbResultRef.current?.saved?.uri);
              thumbResultRef.current = null;
              deleteTempThumbnailFile(videoThumbnailUri);
              setVideoThumbnailUri(null);
              resetPollDraft();
              void resetRecordingState();
              onClose();
            },
          },
        ]
      );
      return;
    }
    pickedVideoUriRef.current = null;
    if (thumbWaiterRef.current) {
      thumbWaiterRef.current.resolve(null);
      thumbWaiterRef.current = null;
    }
    deleteTempThumbnailFile(thumbResultRef.current?.saved?.uri);
    thumbResultRef.current = null;
    deleteTempThumbnailFile(videoThumbnailUri);
    setVideoThumbnailUri(null);
    resetPollDraft();
    void resetRecordingState();
    onClose();
  }, [asScreen, content, onClose, pickedMedia, pollMode, pollOptions, posting, recordMode, resetRecordingState, videoThumbnailUri]);

  useEffect(() => {
    if (!asScreen || !visible || !isFocused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleCloseModal();
      return true;
    });
    return () => sub.remove();
  }, [asScreen, handleCloseModal, isFocused, visible]);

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
      recordedAudioUriRef.current = uri;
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
    if (startingRecordingRef.current || preparingAudio || posting || recordMode) {
      return;
    }
    startingRecordingRef.current = true;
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
      if (!startingRecordingRef.current) return;
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      liveSamplesRef.current = [];
      setLiveRecordBars([]);
      setRecordElapsedMs(0);
      setRecordPaused(false);
      await audioRecorder.prepareToRecordAsync();
      if (!startingRecordingRef.current) {
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
        return;
      }
      audioRecorder.record({ forDuration: MAX_STATUS_AUDIO_DURATION_SECONDS });
      setRecordMode(true);
    } catch (err) {
      await resetRecordingState();
      Alert.alert(
        'Recording failed',
        err instanceof Error ? err.message : 'Could not start audio recording.'
      );
    } finally {
      startingRecordingRef.current = false;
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
    if (pollMode) {
      if (!trimmed) {
        setError('Please enter a poll question.');
        return;
      }
      if (trimmed.length > MAX_POLL_QUESTION_LENGTH) {
        setError(
          `Poll question cannot exceed ${MAX_POLL_QUESTION_LENGTH} characters.`
        );
        return;
      }
      const trimmedOptions = pollOptions.map((o) => o.trim());
      if (
        trimmedOptions.length < MIN_POLL_OPTIONS ||
        trimmedOptions.length > MAX_POLL_OPTIONS
      ) {
        setError(
          `Please provide between ${MIN_POLL_OPTIONS} and ${MAX_POLL_OPTIONS} poll options.`
        );
        return;
      }
      if (trimmedOptions.some((o) => o.length === 0)) {
        setError('All poll options must be non-empty.');
        return;
      }
      if (trimmedOptions.some((o) => o.length > MAX_POLL_OPTION_LENGTH)) {
        setError(
          `Poll options cannot exceed ${MAX_POLL_OPTION_LENGTH} characters.`
        );
        return;
      }
    } else {
      if (!trimmed && !pickedMedia) {
        setError('Please enter some text or select media before publishing.');
        return;
      }
      if (trimmed.length > maxChars) {
        setError(`Post cannot exceed ${maxChars} characters.`);
        return;
      }
    }

    publishingRef.current = true;
    setPosting(true);
    setError(null);
    setUploadProgress(0);

    try {
      if (pollMode) {
        await createPoll({
          question: trimmed,
          options: pollOptions.map((o) => o.trim()),
          durationHours: pollDurationHours,
          spaceId: selectedSpace?.id ?? null,
        });
      } else if (mediaType === 'image' && pickedMedia) {
        await createImageStatus(
          {
            uri: pickedMedia.uri,
            fileName: pickedMedia.fileName,
            mimeType: pickedMedia.mimeType,
            caption: trimmed,
            spaceId: selectedSpace?.id ?? null,
          },
          (pct) => setUploadProgress(pct)
        );
      } else if (mediaType === 'video' && pickedMedia) {
        let savedThumb: SavedVideoThumbnail | null =
          thumbResultRef.current?.uri === pickedMedia.uri
            ? thumbResultRef.current.saved
            : null;
        if (
          !savedThumb &&
          thumbWaiterRef.current?.uri === pickedMedia.uri &&
          thumbResultRef.current?.uri !== pickedMedia.uri
        ) {
          try {
            savedThumb = await Promise.race([
              thumbWaiterRef.current.promise,
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
            ]);
          } catch {
            savedThumb = null;
          }
        }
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
            thumbnailUri: savedThumb?.uri ?? videoThumbnailUri ?? null,
            thumbnailAspectRatio: savedThumb?.aspectRatio ?? null,
            spaceId: selectedSpace?.id ?? null,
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
            spaceId: selectedSpace?.id ?? null,
          },
          (pct) => setUploadProgress(pct)
        );
      } else {
        await createTextStatus({
          textContent: trimmed,
          spaceId: selectedSpace?.id ?? null,
        });
      }

      pickedVideoUriRef.current = null;
      thumbWaiterRef.current = null;
      thumbResultRef.current = null;
      setVideoThumbnailUri(null);
      if (recordedAudioUriRef.current) {
        deleteTempAudioFile(recordedAudioUriRef.current);
        recordedAudioUriRef.current = null;
      }
      setContent('');
      setPollMode(false);
      setPollOptions(['', '']);
      setPollDurationHours(24);
      setPollPreview(false);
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
    (pollMode
      ? Boolean(content.trim()) &&
        pollOptions.filter((o) => o.trim().length > 0).length >= MIN_POLL_OPTIONS
      : Boolean(content.trim()) || Boolean(pickedMedia)) &&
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
                backgroundColor: theme.primary,
                opacity: canPublish ? 1 : 0.4,
              },
            ]}>
            {posting ? (
              <View style={styles.publishLoading}>
                <ActivityIndicator
                  color={theme.primaryForeground}
                  size={14}
                />
                {uploadProgress > 0 && uploadProgress < 100 ? (
                  <Text
                    style={[
                      styles.screenPostBtnText,
                      { color: theme.primaryForeground },
                    ]}>
                    {uploadProgress}%
                  </Text>
                ) : null}
              </View>
            ) : (
              <Text
                style={[
                  styles.screenPostBtnText,
                  { color: theme.primaryForeground },
                ]}>
                Post
              </Text>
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
                <View style={styles.threadAuthorHeaderRow}>
                  <Text
                    numberOfLines={1}
                    style={[styles.threadAuthorName, { color: theme.text }]}
                  >
                    {authorDisplayName}
                  </Text>
                  <ChevronRight
                    size={14}
                    color={theme.textSecondary}
                    strokeWidth={2.2}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      selectedSpace
                        ? `Selected Space ${selectedSpace.name}, tap to change`
                        : 'Tag Space'
                    }
                    hitSlop={6}
                    onPress={() => {
                      setPendingSpacePickerCallback((space) => {
                        setSelectedSpace(space);
                      });
                      router.push('/space-picker' as never);
                    }}
                    style={({ pressed }) => [
                      styles.spaceTagBtn,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.spaceTagText,
                        {
                          color: selectedSpace
                            ? theme.primary
                            : theme.textSecondary,
                        },
                      ]}
                    >
                      {selectedSpace ? selectedSpace.name : 'Tag Space'}
                    </Text>
                  </Pressable>
                  {selectedSpace ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Remove selected Space"
                      hitSlop={8}
                      onPress={() => setSelectedSpace(null)}
                      style={styles.spaceClearBtn}
                    >
                      <X size={13} color={theme.textSecondary} strokeWidth={2.2} />
                    </Pressable>
                  ) : null}
                </View>

                <TextInput
                  multiline
                  autoFocus
                  maxLength={maxChars}
                  placeholder={
                    pollMode
                      ? 'Ask a question...'
                      : pickedMedia
                        ? 'Add a caption (optional)...'
                        : "What's new?"
                  }
                  placeholderTextColor={composerPlaceholderColor}
                  cursorColor={theme.primary}
                  selectionColor={theme.primary}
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

                <MentionSuggestionsList
                  suggestions={mentionSuggestions}
                  onSelect={selectMention}
                />

                {pickedMedia ? (
                  <StatusPickedMediaPreview
                    mediaType={mediaType}
                    uri={pickedMedia.uri}
                    durationSeconds={pickedMedia.durationSeconds}
                    waveform={pickedMedia.waveform}
                    thumbnailUri={videoThumbnailUri}
                    onVideoThumbnailCaptured={handleVideoThumbnailCaptured}
                    onVideoThumbnailFailed={handleVideoThumbnailFailed}
                    onRemove={handleRemoveMedia}
                  />
                ) : null}

                {recordMode ? (
                  <StatusAudioRecorderCard
                    recordPaused={recordPaused}
                    recordElapsedMs={recordElapsedMs}
                    liveRecordBars={liveRecordBars}
                    finalizingRecording={finalizingRecording}
                    onCancel={() => void resetRecordingState()}
                    onTogglePause={handleTogglePauseRecording}
                    onStop={() => void finalizeRecording()}
                  />
                ) : null}

                {pollMode ? (
                  <PollComposerSection
                    question={content}
                    options={pollOptions}
                    durationHours={pollDurationHours}
                    showPreview={pollPreview}
                    theme={theme}
                    onChangeOption={(idx, val) => {
                      setError(null);
                      setPollOptions((prev) =>
                        prev.map((item, i) => (i === idx ? val : item))
                      );
                    }}
                    onAddOption={() => {
                      setError(null);
                      setPollOptions((prev) =>
                        prev.length < MAX_POLL_OPTIONS ? [...prev, ''] : prev
                      );
                    }}
                    onRemoveOption={(idx) => {
                      setError(null);
                      setPollOptions((prev) =>
                        prev.length > MIN_POLL_OPTIONS
                          ? prev.filter((_, i) => i !== idx)
                          : prev
                      );
                    }}
                    onChangeDuration={setPollDurationHours}
                    onTogglePreview={() => setPollPreview((p) => !p)}
                    onExitPollMode={() => {
                      setPollMode(false);
                      setPollPreview(false);
                      setError(null);
                    }}
                  />
                ) : null}

                {!pickedMedia && !recordMode && !pollMode ? (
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

                    <Pressable
                      onPress={() => {
                        setError(null);
                        setPollMode(true);
                        if (content.length > MAX_POLL_QUESTION_LENGTH) {
                          setContent(content.slice(0, MAX_POLL_QUESTION_LENGTH));
                        }
                      }}
                      hitSlop={8}
                      style={[
                        styles.screenToolBtn,
                        { backgroundColor: theme.backgroundElement },
                      ]}>
                      <BarChart2 size={16} color={theme.textSecondary} />
                      <Text
                        style={[
                          styles.screenToolText,
                          { color: theme.textSecondary },
                        ]}>
                        Poll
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
                          backgroundColor: theme.primary,
                        },
                      ]}
                    />
                  </View>
                ) : null}
              </View>
            </View>

            <View style={styles.screenFooterMeta}>
              <Text
                style={[styles.screenFooterHint, { color: theme.textSecondary }]}>
                Videos up to {MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB · Audio
                up to {MAX_STATUS_AUDIO_BYTES / (1024 * 1024)} MB
              </Text>
              <Text
                style={[
                  styles.screenFooterCounter,
                  { color: theme.textSecondary },
                ]}>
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
              <StatusPickedMediaPreview
                mediaType={mediaType}
                uri={pickedMedia.uri}
                durationSeconds={pickedMedia.durationSeconds}
                waveform={pickedMedia.waveform}
                thumbnailUri={videoThumbnailUri}
                onVideoThumbnailCaptured={handleVideoThumbnailCaptured}
                onVideoThumbnailFailed={handleVideoThumbnailFailed}
                onRemove={handleRemoveMedia}
              />
            ) : null}

            {/* Live microphone recorder */}
            {recordMode ? (
              <StatusAudioRecorderCard
                recordPaused={recordPaused}
                recordElapsedMs={recordElapsedMs}
                liveRecordBars={liveRecordBars}
                finalizingRecording={finalizingRecording}
                onCancel={() => void resetRecordingState()}
                onTogglePause={handleTogglePauseRecording}
                onStop={() => void finalizeRecording()}
              />
            ) : null}

            {/* Media picker buttons */}
            {!pickedMedia && !recordMode && !pollMode ? (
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
                      tintColor={theme.primaryRing}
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
                      tintColor={theme.primaryRing}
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
                      <ActivityIndicator size={16} color={theme.primaryRing} />
                    ) : (
                      <Upload size={17} color={theme.primaryRing} />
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
                    <Mic size={17} color={theme.primaryRing} />
                    <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                      Record Audio
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      setError(null);
                      setPollMode(true);
                      if (content.length > MAX_POLL_QUESTION_LENGTH) {
                        setContent(content.slice(0, MAX_POLL_QUESTION_LENGTH));
                      }
                    }}
                    style={[
                      styles.mediaBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    <BarChart2 size={17} color={theme.primaryRing} />
                    <Text style={[styles.mediaBtnText, { color: theme.text }]}>
                      Poll
                    </Text>
                  </Pressable>
                </View>
                <Text
                  style={[styles.videoLimitHint, { color: theme.textSecondary }]}>
                  Videos up to {MAX_STATUS_VIDEO_BYTES / (1024 * 1024)} MB ({MAX_STATUS_VIDEO_DURATION_SECONDS}s) ·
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
                  pollMode
                    ? 'Ask a question...'
                    : pickedMedia
                      ? 'Add a caption (required)...'
                      : "Share what's on your mind..."
                }
                placeholderTextColor={composerPlaceholderColor}
                cursorColor={theme.primary}
                selectionColor={theme.primary}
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

            <MentionSuggestionsList
              suggestions={mentionSuggestions}
              onSelect={selectMention}
            />

            {pollMode ? (
              <PollComposerSection
                question={content}
                options={pollOptions}
                durationHours={pollDurationHours}
                showPreview={pollPreview}
                theme={theme}
                onChangeOption={(idx, val) => {
                  setError(null);
                  setPollOptions((prev) =>
                    prev.map((item, i) => (i === idx ? val : item))
                  );
                }}
                onAddOption={() => {
                  setError(null);
                  setPollOptions((prev) =>
                    prev.length < MAX_POLL_OPTIONS ? [...prev, ''] : prev
                  );
                }}
                onRemoveOption={(idx) => {
                  setError(null);
                  setPollOptions((prev) =>
                    prev.length > MIN_POLL_OPTIONS
                      ? prev.filter((_, i) => i !== idx)
                      : prev
                  );
                }}
                onChangeDuration={setPollDurationHours}
                onTogglePreview={() => setPollPreview((p) => !p)}
                onExitPollMode={() => {
                  setPollMode(false);
                  setPollPreview(false);
                  setError(null);
                }}
              />
            ) : null}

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
                    { width: `${uploadProgress}%`, backgroundColor: theme.primary },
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
                  backgroundColor: theme.primary,
                  opacity:
                    (!content.trim() && !pickedMedia) || posting || recordMode || preparingAudio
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
                  Publish
                </Text>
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
    backgroundColor: Colors.light.backdrop,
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
    backgroundColor: Colors.light.dangerSoft,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.light.dangerBorder,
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
  threadAuthorHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginBottom: 2,
  },
  threadAuthorName: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '700',
  },
  spaceTagBtn: {
    flexShrink: 1,
    paddingVertical: 1,
  },
  spaceTagText: {
    fontSize: 14,
    fontWeight: '600',
  },
  spaceClearBtn: {
    padding: 2,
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
    gap: 12,
    justifyContent: 'space-between',
    marginTop: 16,
    paddingTop: 4,
  },
  screenFooterHint: {
    flex: 1,
    flexShrink: 1,
    fontSize: 11,
    lineHeight: 15,
  },
  screenFooterCounter: {
    flexShrink: 0,
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    lineHeight: 15,
    textAlign: 'right',
  },
});
