import {
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
} from 'expo-audio';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { AudioWaveformBar } from './AudioWaveformBar';
import { getAttachmentCardWidth } from './attachment-helpers';
import { getApiAccessToken } from '@/services/api/client';
import { resolveAttachmentUrl } from '@/services/api/messages.api';
import {
  cacheMediaFile,
  getCachedMediaUri,
} from '@/services/cache/offline-cache';
import {
  ensureAttachmentLocalFile,
  getCachedAttachmentUriSync,
} from '@/services/chat/attachment-files';
import { chatAudioCoordinator } from '@/services/chat/audio-lifecycle';
import type { Message } from '@/types/chat';

type VoiceMessageBubbleProps = {
  voice?: NonNullable<Message['voice']> | null;
  attachment?: Message['attachment'];
  e2eeMedia?: Message['e2eeMedia'];
};

function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function VoiceMessageBubble({
  voice,
  attachment,
  e2eeMedia,
}: VoiceMessageBubbleProps) {
  const theme = useTheme();
  const isDark = useColorScheme() === 'dark';
  const { width: windowWidth } = useWindowDimensions();
  const cardWidth = getAttachmentCardWidth(windowWidth);
  const isE2ee = Boolean(e2eeMedia && attachment);
  const url = isE2ee ? null : voice ? resolveAttachmentUrl(voice.url) : null;
  const token = getApiAccessToken();
  const [localUri, setLocalUri] = useState<string | null>(() =>
    isE2ee && attachment
      ? getCachedAttachmentUriSync(
          attachment.id,
          e2eeMedia?.fileName || attachment.fileName || 'voice-message.m4a',
          true
        )
      : null
  );
  const [activated, setActivated] = useState(false);
  const autoPlayPendingRef = useRef(false);
  const instanceId = useId();
  const coordinatorToken = `voice:${instanceId}`;

  const attachmentId = attachment?.id ?? null;
  const attachmentFileName = attachment?.fileName ?? null;
  const attachmentMimeType = attachment?.mimeType ?? null;
  const attachmentByteSize = attachment?.byteSize ?? 0;
  const attachmentUrl = attachment?.url ?? null;
  const e2eeFileName = e2eeMedia?.fileName ?? null;
  const e2eeMimeType = e2eeMedia?.mimeType ?? null;
  const e2eeByteSize = e2eeMedia?.byteSize ?? 0;
  const e2eeKeyBase64 = e2eeMedia?.keyBase64 ?? null;
  const e2eeIvBase64 = e2eeMedia?.ivBase64 ?? null;
  const e2eeSha256 = e2eeMedia?.sha256Base64 ?? null;
  const e2eeDurationMs = e2eeMedia?.durationMs;
  const voiceId = voice?.id ?? null;

  const resolvedSourceUri = isE2ee ? localUri : (localUri ?? url);
  const player = useAudioPlayer(
    activated && resolvedSourceUri
      ? {
          uri: resolvedSourceUri,
          headers:
            localUri || isE2ee
              ? undefined
              : token
                ? { Authorization: `Bearer ${token}` }
                : undefined,
        }
      : null,
    { updateInterval: 250 }
  );
  const status = useAudioPlayerStatus(player);

  const pauseSelf = useCallback(() => {
    try {
      player.pause();
    } catch {
      // Ignore pause errors on released player
    }
  }, [player]);

  useEffect(() => {
    return () => {
      chatAudioCoordinator.release(coordinatorToken);
      try {
        if (player.playing) {
          player.pause();
        }
      } catch {
        // Ignore released player
      }
    };
  }, [coordinatorToken, player]);

  useEffect(() => {
    if (status.didJustFinish) {
      chatAudioCoordinator.release(coordinatorToken);
    }
  }, [coordinatorToken, status.didJustFinish]);

  useEffect(() => {
    if (!activated || !autoPlayPendingRef.current || !status.isLoaded) return;
    autoPlayPendingRef.current = false;
    void setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    }).catch(() => {});
    chatAudioCoordinator.claim(coordinatorToken, pauseSelf);
    try {
      player.play();
    } catch {
      chatAudioCoordinator.release(coordinatorToken);
    }
  }, [activated, coordinatorToken, pauseSelf, player, status.isLoaded]);

  useEffect(() => {
    if (isE2ee && attachmentId && attachmentUrl && e2eeKeyBase64 && e2eeIvBase64 && e2eeSha256) {
      let active = true;
      void ensureAttachmentLocalFile({
        attachment: {
          id: attachmentId,
          fileName: attachmentFileName ?? e2eeFileName ?? 'voice-message.m4a',
          mimeType: attachmentMimeType ?? e2eeMimeType ?? 'audio/mp4',
          byteSize: attachmentByteSize || e2eeByteSize,
          url: attachmentUrl,
        },
        e2eeMedia: {
          keyBase64: e2eeKeyBase64,
          ivBase64: e2eeIvBase64,
          sha256Base64: e2eeSha256,
          fileName: e2eeFileName ?? attachmentFileName ?? 'voice-message.m4a',
          mimeType: e2eeMimeType ?? attachmentMimeType ?? 'audio/mp4',
          byteSize: e2eeByteSize || attachmentByteSize,
          durationMs: e2eeDurationMs,
          isVoice: true,
        },
      })
        .then((res) => {
          if (active && res.fileUri && !player.playing) {
            setLocalUri(res.fileUri);
          }
        })
        .catch(() => {
          // Decryption or download failed for this device; never fall back to raw URL
        });
      return () => {
        active = false;
      };
    }

    if (!url || !voiceId) return;
    let active = true;
    const cacheKey = `voice:${voiceId}`;
    void getCachedMediaUri(cacheKey).then((uri) => {
      if (!active) return;
      if (uri) {
        setLocalUri(uri);
        return;
      }
      void cacheMediaFile({
        key: cacheKey,
        url,
        kind: 'audio',
        scope: 'chat',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }).then((downloadedUri) => {
        // Only switch sources while paused so a download finishing during
        // playback never restarts the voice note.
        if (active && downloadedUri && !player.playing) {
          setLocalUri(downloadedUri);
        }
      });
    });
    return () => {
      active = false;
    };
  }, [
    attachmentByteSize,
    attachmentFileName,
    attachmentId,
    attachmentMimeType,
    attachmentUrl,
    e2eeByteSize,
    e2eeDurationMs,
    e2eeFileName,
    e2eeIvBase64,
    e2eeKeyBase64,
    e2eeMimeType,
    e2eeSha256,
    isE2ee,
    player,
    token,
    url,
    voiceId,
  ]);

  const rawDurationMs = e2eeMedia?.durationMs ?? voice?.durationMs ?? 0;
  const seedId = attachment?.id ?? voice?.id ?? 'voice';
  const durationSec =
    status.duration > 0 ? status.duration : rawDurationMs / 1000;
  const currentSec = status.currentTime > 0 ? status.currentTime : 0;
  const progress =
    durationSec > 0 ? Math.min(1, Math.max(0, currentSec / durationSec)) : 0;

  const handleTogglePlay = () => {
    if (!localUri && !url) return;
    if (!activated) {
      autoPlayPendingRef.current = true;
      setActivated(true);
      return;
    }
    if (status.playing) {
      player.pause();
      chatAudioCoordinator.release(coordinatorToken);
      return;
    }
    void setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
    }).catch(() => {});
    chatAudioCoordinator.claim(coordinatorToken, pauseSelf);
    if (status.didJustFinish || (durationSec > 0 && currentSec >= durationSec - 0.1)) {
      void player.seekTo(0).then(() => player.play());
      return;
    }
    player.play();
  };

  return (
    <View style={[styles.row, { width: cardWidth }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Pause voice message' : 'Play voice message'}
        onPress={handleTogglePlay}
        style={({ pressed }) => [
          styles.playBtn,
          { backgroundColor: theme.primary, opacity: pressed ? 0.8 : 1 },
        ]}>
        <SymbolView
          name={
            status.playing
              ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
              : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
          }
          size={16}
          tintColor={theme.primaryForeground}
        />
      </Pressable>

      <View style={styles.trackCol}>
        <AudioWaveformBar
          seedId={seedId}
          progress={progress}
          barCount={24}
          maxHeight={20}
          activeColor={isDark ? theme.primary : theme.primaryRing}
          inactiveColor={theme.mutedTrack}
        />
        <View style={styles.metaRow}>
          <Text style={[styles.timeText, { color: theme.textSecondary }]}>
            {status.playing || currentSec > 0
              ? `${formatSeconds(currentSec)} / ${formatSeconds(durationSec)}`
              : formatSeconds(durationSec)}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingVertical: 2,
  },
  playBtn: {
    alignItems: 'center',
    borderRadius: 17,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  trackCol: {
    flex: 1,
    gap: 4,
    minWidth: 110,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  timeText: {
    fontSize: 11,
    fontWeight: '600',
  },
});
