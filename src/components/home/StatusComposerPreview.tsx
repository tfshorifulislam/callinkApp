import { Image } from 'expo-image';
import type { VideoThumbnail } from 'expo-video';
import { SymbolView } from 'expo-symbols';
import { Pause, Play, Square, X } from 'lucide-react-native';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { StatusAudioPlayer } from '@/components/home/StatusAudioPlayer';
import {
  AUDIO_WAVEFORM_BAR_COUNT,
  formatAudioClock,
} from '@/components/home/audio-post-helpers';
import { StatusVideoPlayer } from '@/components/shared/video/StatusVideoPlayer';
import { Colors, withAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { MAX_STATUS_AUDIO_DURATION_SECONDS } from '@/services/api/statuses.api';

export interface StatusPickedMediaPreviewProps {
  mediaType: 'none' | 'image' | 'video' | 'audio';
  uri: string;
  durationSeconds?: number;
  waveform?: number[];
  thumbnailUri?: string | null;
  onVideoThumbnailCaptured?: (thumbnail: VideoThumbnail, uri: string) => void;
  onVideoThumbnailFailed?: (uri: string) => void;
  onRemove: () => void;
}

/**
 * Preview box for an attached image, video, or audio clip in the Status
 * composer (shared between the full-screen route and modal sheet).
 */
export function StatusPickedMediaPreview({
  mediaType,
  uri,
  durationSeconds,
  waveform,
  thumbnailUri,
  onVideoThumbnailCaptured,
  onVideoThumbnailFailed,
  onRemove,
}: StatusPickedMediaPreviewProps) {
  if (mediaType === 'audio') {
    return (
      <View style={styles.pickedAudioWrap}>
        <StatusAudioPlayer
          key={uri}
          postId={`composer:${uri}`}
          audioUrl={uri}
          localUri={uri}
          durationSeconds={durationSeconds}
          waveform={waveform}
          eagerLoad
        />
        <Pressable onPress={onRemove} style={styles.removeAudioBtn}>
          <X size={15} color={Colors.light.onMedia} />
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.pickedWrap}>
      {mediaType === 'video' ? (
        <StatusVideoPlayer
          uri={uri}
          style={styles.pickedPreview}
          loop
          posterSource={thumbnailUri ? { uri: thumbnailUri } : null}
          posterRecyclingKey={`composer:${uri}`}
          onLocalThumbnailCaptured={onVideoThumbnailCaptured}
          onLocalThumbnailFailed={onVideoThumbnailFailed}
        />
      ) : (
        <Image
          source={{ uri }}
          style={styles.pickedPreview}
          contentFit="cover"
        />
      )}
      <Pressable onPress={onRemove} style={styles.removeImgBtn}>
        <SymbolView
          name={{ ios: 'xmark', android: 'close', web: 'close' }}
          size={16}
          tintColor={Colors.light.onMedia}
        />
      </Pressable>
    </View>
  );
}

export interface StatusAudioRecorderCardProps {
  recordPaused: boolean;
  recordElapsedMs: number;
  liveRecordBars: number[];
  finalizingRecording: boolean;
  onCancel: () => void;
  onTogglePause: () => void;
  onStop: () => void;
}

/**
 * Live microphone recorder card showing animated metering bars and
 * Cancel / Pause / Stop actions.
 */
export function StatusAudioRecorderCard({
  recordPaused,
  recordElapsedMs,
  liveRecordBars,
  finalizingRecording,
  onCancel,
  onTogglePause,
  onStop,
}: StatusAudioRecorderCardProps) {
  const theme = useTheme();

  return (
    <View
      style={[
        styles.recordingCard,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
        },
      ]}
    >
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
                    i >= offset ? theme.primary : theme.border,
                },
              ]}
            />
          );
        })}
      </View>

      <View style={styles.recordingActionsRow}>
        <Pressable
          onPress={onCancel}
          disabled={finalizingRecording}
          style={[styles.recCancelBtn, { borderColor: theme.border }]}
        >
          <X size={16} color={theme.textSecondary} />
          <Text style={[styles.recActionText, { color: theme.textSecondary }]}>
            Cancel
          </Text>
        </Pressable>

        <Pressable
          onPress={onTogglePause}
          disabled={finalizingRecording}
          style={[styles.recPauseBtn, { borderColor: theme.border }]}
        >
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
          onPress={onStop}
          disabled={finalizingRecording}
          style={[styles.recStopBtn, { backgroundColor: theme.primary }]}
        >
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
                style={[styles.recStopText, { color: theme.primaryForeground }]}
              >
                Stop
              </Text>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pickedWrap: {
    borderRadius: 14,
    height: 200,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 10,
  },
  pickedPreview: {
    backgroundColor: Colors.light.mediaBackground,
    height: '100%',
    width: '100%',
  },
  removeImgBtn: {
    alignItems: 'center',
    backgroundColor: withAlpha(Colors.light.mediaBackground, 0.65),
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
    backgroundColor: withAlpha(Colors.light.mediaBackground, 0.65),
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
    backgroundColor: Colors.light.dangerSolid,
  },
  recordingDotPaused: {
    backgroundColor: Colors.light.callSubtext,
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
    paddingVertical: 9,
  },
  recActionText: {
    fontSize: 12,
    fontWeight: '700',
  },
  recStopText: {
    fontSize: 12,
    fontWeight: '700',
  },
});
