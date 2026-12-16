import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Brand } from '@/constants/brand';
import type { MusicTrack } from '@/types/chat';

type StatusMusicBadgeProps = {
  track: MusicTrack;
  startSeconds: number;
  endSeconds: number;
  onRemove?: () => void;
};

export const StatusMusicBadge = memo(function StatusMusicBadge({
  track,
  startSeconds,
  endSeconds,
  onRemove,
}: StatusMusicBadgeProps) {
  const player = useAudioPlayer(track.audioUrl, { updateInterval: 300 });
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    if (status.playing && status.currentTime >= endSeconds) {
      void player.seekTo(startSeconds).then(() => player.play());
    }
  }, [endSeconds, player, startSeconds, status.currentTime, status.playing]);

  const handleToggle = useCallback(() => {
    if (status.playing) {
      player.pause();
      return;
    }
    const targetStart =
      status.currentTime < startSeconds || status.currentTime >= endSeconds
        ? startSeconds
        : status.currentTime;
    void player.seekTo(targetStart).then(() => player.play());
  }, [endSeconds, player, startSeconds, status.currentTime, status.playing]);

  return (
    <View style={styles.pill}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Pause music clip' : 'Play music clip'}
        onPress={handleToggle}
        style={styles.playBtn}>
        <SymbolView
          name={
            status.playing
              ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
              : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
          }
          size={14}
          tintColor={Brand.colors.primaryForegroundDark}
        />
      </Pressable>
      <View style={styles.meta}>
        <Text numberOfLines={1} style={styles.title}>
          {track.title} · {track.artist}
        </Text>
        <Text style={styles.range}>
          {startSeconds}s–{endSeconds}s
        </Text>
      </View>
      {onRemove ? (
        <Pressable onPress={onRemove} hitSlop={8}>
          <SymbolView
            name={{ ios: 'xmark', android: 'close', web: 'close' }}
            size={15}
            tintColor="#E2E8F0"
          />
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  pill: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  playBtn: {
    alignItems: 'center',
    backgroundColor: Brand.colors.primary,
    borderRadius: 13,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
  meta: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  title: { color: '#FFFFFF', fontSize: 12, fontWeight: '700', flexShrink: 1 },
  range: { color: '#94A3B8', fontSize: 11, fontWeight: '600' },
});
