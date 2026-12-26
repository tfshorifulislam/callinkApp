import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { AudioWaveformBar } from './AudioWaveformBar';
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

  useEffect(() => {
    if (!activated || !autoPlayPendingRef.current || !status.isLoaded) return;
    autoPlayPendingRef.current = false;
    try {
      player.play();
    } catch {
      // Non-fatal if OS blocks autoplay
    }
  }, [activated, player, status.isLoaded]);

  useEffect(() => {
    if (isE2ee && attachment && e2eeMedia) {
      let active = true;
      void ensureAttachmentLocalFile({ attachment, e2eeMedia })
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

    if (!url || !voice) return;
    let active = true;
    const cacheKey = `voice:${voice.id}`;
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
  }, [attachment, e2eeMedia, isE2ee, player, token, url, voice]);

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
      return;
    }
    if (status.didJustFinish || (durationSec > 0 && currentSec >= durationSec - 0.1)) {
      void player.seekTo(0).then(() => player.play());
      return;
    }
    player.play();
  };

  return (
    <View style={styles.row}>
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
    minWidth: 190,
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
