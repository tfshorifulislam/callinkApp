import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { listMusicTracks } from '@/services/api/music.api';
import type { MusicTrack } from '@/types/chat';

const CLIP_DURATION_SECONDS = 15;

export type SelectedStatusMusic = {
  track: MusicTrack;
  startSeconds: number;
  endSeconds: number;
};

type MusicPickerModalProps = {
  visible: boolean;
  onClose: () => void;
  onSelect: (selection: SelectedStatusMusic) => void;
};

export function MusicPickerModal({
  visible,
  onClose,
  onSelect,
}: MusicPickerModalProps) {
  const theme = useTheme();
  const [search, setSearch] = useState('');
  const [tracks, setTracks] = useState<MusicTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewTrack, setPreviewTrack] = useState<MusicTrack | null>(null);
  const [clipStart, setClipStart] = useState(0);

  const player = useAudioPlayer(previewTrack?.audioUrl ?? null, {
    updateInterval: 300,
  });
  const status = useAudioPlayerStatus(player);

  const loadTracks = useCallback(async (queryText: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await listMusicTracks({ search: queryText, limit: 25 });
      setTracks(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load music tracks.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      try {
        player.pause();
      } catch {
        // Ignore pause on unmount/close
      }
      return;
    }
    const timer = setTimeout(() => {
      void loadTracks(search);
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [loadTracks, player, search, visible]);

  const handleTogglePreview = (track: MusicTrack) => {
    if (previewTrack?.id === track.id) {
      if (status.playing) {
        player.pause();
      } else {
        void player.seekTo(clipStart).then(() => player.play());
      }
      return;
    }
    setPreviewTrack(track);
    setClipStart(0);
    setTimeout(() => {
      try {
        player.play();
      } catch {
        // Ignore auto-play failure
      }
    }, 120);
  };

  const handleConfirmTrack = (track: MusicTrack) => {
    try {
      player.pause();
    } catch {
      // Ignore
    }
    const maxStart = Math.max(0, track.durationSeconds - CLIP_DURATION_SECONDS);
    const start = Math.min(clipStart, maxStart);
    const end = Math.min(
      track.durationSeconds,
      start + CLIP_DURATION_SECONDS
    );
    onSelect({
      track,
      startSeconds: start,
      endSeconds: Math.max(start + 1, end),
    });
    onClose();
  };

  const startOptions = previewTrack
    ? [0, 15, 30, 45].filter((s) => s < Math.max(1, previewTrack.durationSeconds - 2))
    : [0];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>Add Music</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          <View
            style={[
              styles.searchBox,
              { backgroundColor: theme.backgroundElement, borderColor: theme.border },
            ]}>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={16}
              tintColor={theme.textSecondary}
            />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search tracks or artists..."
              placeholderTextColor={theme.textSecondary}
              style={[styles.searchInput, { color: theme.text }]}
            />
          </View>

          {previewTrack ? (
            <View
              style={[
                styles.clipBar,
                { backgroundColor: theme.backgroundElement, borderColor: theme.border },
              ]}>
              <Text numberOfLines={1} style={{ color: theme.text, fontSize: 12, fontWeight: '700' }}>
                Clip start for &quot;{previewTrack.title}&quot;
              </Text>
              <View style={styles.clipOptionsRow}>
                {startOptions.map((sec) => {
                  const active = clipStart === sec;
                  return (
                    <Pressable
                      key={sec}
                      onPress={() => {
                        setClipStart(sec);
                        void player.seekTo(sec).then(() => player.play());
                      }}
                      style={[
                        styles.clipChip,
                        {
                          backgroundColor: active
                            ? Brand.colors.primary
                            : theme.card,
                          borderColor: theme.border,
                        },
                      ]}>
                      <Text
                        style={{
                          color: active
                            ? Brand.colors.primaryForeground
                            : theme.text,
                          fontSize: 11,
                          fontWeight: '700',
                        }}>
                        {sec}s
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {loading && tracks.length === 0 ? (
            <View style={styles.centered}>
              <ActivityIndicator color={Brand.colors.primary} />
            </View>
          ) : error && tracks.length === 0 ? (
            <View style={styles.centered}>
              <Text style={{ color: theme.error, fontSize: 13 }}>{error}</Text>
            </View>
          ) : (
            <FlatList
              data={tracks}
              keyExtractor={(item) => item.id}
              windowSize={7}
              maxToRenderPerBatch={6}
              removeClippedSubviews={Platform.OS === 'android'}
              contentContainerStyle={styles.list}
              ListEmptyComponent={
                <View style={styles.centered}>
                  <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                    No tracks found.
                  </Text>
                </View>
              }
              renderItem={({ item }) => {
                const isPreviewing =
                  previewTrack?.id === item.id && status.playing;
                return (
                  <View
                    style={[
                      styles.trackRow,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                      },
                    ]}>
                    {item.coverImageUrl ? (
                      <Image
                        source={{ uri: item.coverImageUrl }}
                        style={styles.cover}
                        contentFit="cover"
                      />
                    ) : (
                      <View
                        style={[
                          styles.cover,
                          styles.coverFallback,
                          { backgroundColor: theme.card },
                        ]}>
                        <SymbolView
                          name={{
                            ios: 'music.note',
                            android: 'music_note',
                            web: 'music_note',
                          }}
                          size={18}
                          tintColor={Brand.colors.primary}
                        />
                      </View>
                    )}

                    <View style={styles.trackInfo}>
                      <Text
                        numberOfLines={1}
                        style={[styles.trackTitle, { color: theme.text }]}>
                        {item.title}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={{ color: theme.textSecondary, fontSize: 11 }}>
                        {item.artist} · {item.genre} · {item.durationSeconds}s
                      </Text>
                    </View>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={isPreviewing ? 'Pause preview' : 'Preview track'}
                      onPress={() => handleTogglePreview(item)}
                      style={[
                        styles.previewBtn,
                        { backgroundColor: theme.card, borderColor: theme.border },
                      ]}>
                      <SymbolView
                        name={
                          isPreviewing
                            ? { ios: 'pause.fill', android: 'pause', web: 'pause' }
                            : { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }
                        }
                        size={16}
                        tintColor={theme.text}
                      />
                    </Pressable>

                    <Pressable
                      onPress={() => handleConfirmTrack(item)}
                      style={[
                        styles.useBtn,
                        { backgroundColor: Brand.colors.primary },
                      ]}>
                      <Text style={styles.useBtnText}>Use</Text>
                    </Pressable>
                  </View>
                );
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: 1,
    gap: 10,
    maxHeight: '85%',
    minHeight: 340,
    padding: 16,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: { fontSize: 18, fontWeight: '700' },
  searchBox: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  clipBar: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
    padding: 10,
  },
  clipOptionsRow: { flexDirection: 'row', gap: 8 },
  clipChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
  },
  list: { gap: 8, paddingBottom: 16 },
  trackRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    padding: 8,
  },
  cover: { borderRadius: 8, height: 42, width: 42 },
  coverFallback: { alignItems: 'center', justifyContent: 'center' },
  trackInfo: { flex: 1, gap: 2, minWidth: 0 },
  trackTitle: { fontSize: 13, fontWeight: '700' },
  previewBtn: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  useBtn: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  useBtnText: {
    color: Brand.colors.primaryForeground,
    fontSize: 12,
    fontWeight: '700',
  },
});
