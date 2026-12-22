import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import type { SparkItem, StatusItem } from '@/types/chat';
import {
  getMyStatusSpark,
  getStatusSparks,
  resolveSparkMediaUrl,
} from '@/services/api/sparks.api';
import { getStatusById } from '@/services/api/statuses.api';
import { ContributeModal } from '@/components/home/ContributeModal';
import { StatusAudioPlayer } from '@/components/home/StatusAudioPlayer';

const SPARKS_PAGE_SIZE = 9;
const CONTENT_MAX_WIDTH = 560;

function formatSparkTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function StatusSparkResponsesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { statusId } = useLocalSearchParams<{ statusId: string }>();
  const id = Array.isArray(statusId) ? statusId[0] : statusId;

  const [items, setItems] = useState<SparkItem[]>([]);
  const [contributionCount, setContributionCount] = useState(0);
  const [contributedByMe, setContributedByMe] = useState(false);
  const [statusType, setStatusType] = useState<'image' | 'audio' | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contributing, setContributing] = useState(false);

  const cursorRef = useRef<string | null>(null);
  const hasMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);

  const loadFirstPage = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (!id) return;
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [page, mine, status] = await Promise.all([
          getStatusSparks(id, { limit: SPARKS_PAGE_SIZE }),
          getMyStatusSpark(id),
          getStatusById(id),
        ]);
        setItems(page.items);
        setContributionCount(mine.contributionCount);
        setContributedByMe(mine.contributedByMe);
        if (status.type === 'image' && Boolean(status.imageUrl)) {
          setStatusType('image');
        } else if (status.type === 'audio' && Boolean(status.audioUrl)) {
          setStatusType('audio');
        } else {
          setStatusType(null);
        }
        cursorRef.current = page.nextCursor;
        hasMoreRef.current = page.hasMore;
        setHasMore(page.hasMore);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Could not load responses.'
        );
      } finally {
        if (mode === 'refresh') setRefreshing(false);
        else setLoading(false);
      }
    },
    [id]
  );

  useEffect(() => {
    if (!id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFirstPage('initial');
  }, [id, loadFirstPage]);

  const loadMore = useCallback(async () => {
    if (!id) return;
    if (loadingMoreRef.current || !hasMoreRef.current || !cursorRef.current) {
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await getStatusSparks(id, {
        cursor: cursorRef.current,
        limit: SPARKS_PAGE_SIZE,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [
          ...prev,
          ...page.items.filter((item) => !seen.has(item.id)),
        ];
      });
      cursorRef.current = page.nextCursor;
      hasMoreRef.current = page.hasMore;
      setHasMore(page.hasMore);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load more responses.'
      );
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [id]);

  const handleContributed = useCallback(async () => {
    setContributing(false);
    await loadFirstPage('refresh');
  }, [loadFirstPage]);

  const handleContributePress = useCallback(() => {
    setContributing(true);
  }, []);

  if (!id) {
    return (
      <SafeAreaView
        edges={['top', 'bottom']}
        style={[styles.screen, { backgroundColor: theme.background }]}>
        <View style={styles.centered}>
          <Text style={[styles.errorTitle, { color: theme.error }]}>
            Invalid Status
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const renderItem = useCallback(
    ({ item }: { item: SparkItem }) => {
      const imageUri = resolveSparkMediaUrl(item.imageUrl);
      const audioUri = resolveSparkMediaUrl(item.audioUrl);
      const isAudio = item.type === 'audio';
      const username = item.author.username.replace(/^@/, '');
      return (
        <Pressable
          accessibilityLabel={`Spark by ${item.author.name}`}
          accessibilityRole="button"
          hitSlop={6}
          style={styles.gridCell}
          onPress={() => {}}>
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {isAudio ? (
              <View style={[styles.audioPoster, { backgroundColor: '#000000' }]}>
                {typeof item.audioDurationSeconds === 'number' ? (
                  <Text style={[styles.durationText, { color: 'rgba(255,255,255,0.85)' }]}>
                    {Math.floor(item.audioDurationSeconds / 60)}:{String(
                      Math.floor(item.audioDurationSeconds % 60)
                    ).padStart(2, '0')}
                  </Text>
                ) : null}
                {audioUri ? (
                  <StatusAudioPlayer
                    postId={`response:${item.id}`}
                    audioUrl={audioUri}
                    durationSeconds={item.audioDurationSeconds}
                    waveform={item.audioWaveform}
                    eagerLoad
                  />
                ) : null}
              </View>
            ) : (
              <View style={[styles.imageWrap, { backgroundColor: theme.background }]}>
                {imageUri ? (
                  <Image
                    source={{ uri: imageUri }}
                    style={styles.image}
                    contentFit="cover"
                    transition={200}
                  />
                ) : (
                  <View style={[styles.image, styles.imagePlaceholder]} />
                )}
              </View>
            )}
            <View style={styles.cardFooter}>
              <AvatarBadge
                uri={item.author.avatarUrl}
                name={item.author.name}
                size={24}
              />
              <View style={styles.cardAuthorWrap}>
                <Text
                  numberOfLines={1}
                  style={[styles.cardAuthor, { color: theme.text }]}>
                  {item.author.name}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.cardMeta, { color: theme.textSecondary }]}>
                  @{username} · {formatSparkTime(item.createdAt)}
                </Text>
              </View>
            </View>
          </View>
        </Pressable>
      );
    },
    []
  );

  const keyExtractor = useCallback((item: SparkItem) => item.id, []);

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View style={styles.headerInner}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => router.back()}
            style={({ pressed }) => [
              styles.backButton,
              { backgroundColor: theme.backgroundElement, borderColor: theme.border },
              pressed && { opacity: 0.7 },
            ]}>
            <SymbolView
              name={{
                ios: 'chevron.left',
                android: 'arrow_back',
                web: 'arrow_back',
              }}
              size={18}
              tintColor={theme.text}
            />
          </Pressable>
          <View style={styles.headerText}>
            <Text
              numberOfLines={1}
              style={[styles.title, { color: theme.text }]}>
              Responses
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.subtitle, { color: theme.textSecondary }]}>
              {contributionCount} Spark response{contributionCount !== 1 ? 's' : ''}
            </Text>
          </View>
        </View>
      </View>

      {loading && items.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
          <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
            Loading responses...
          </Text>
        </View>
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.errorTitle, { color: theme.error }]}>
            Could not load responses
          </Text>
          <Text numberOfLines={3} style={[styles.errorText, { color: theme.textSecondary }]}>
            {error}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void loadFirstPage('refresh')}
            style={({ pressed }) => [
              styles.retryBtn,
              {
                borderColor: theme.border,
                backgroundColor: pressed ? theme.backgroundElement : theme.card,
              },
            ]}>
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            No responses yet
          </Text>
          <Text
            numberOfLines={2}
            style={[styles.emptySub, { color: theme.textSecondary }]}>
            Be the first to add a Spark to this Status.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={handleContributePress}
            style={({ pressed }) => [
              styles.emptyContributeBtn,
              {
                backgroundColor: Brand.colors.primary,
                opacity: pressed ? 0.85 : 1,
              },
            ]}>
            <Text style={styles.emptyContributeText}>Add Spark</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          numColumns={3}
          refreshControl={
            <RefreshControl
              onRefresh={() => void loadFirstPage('refresh')}
              refreshing={refreshing}
              tintColor={Brand.colors.primary}
            />
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator color={Brand.colors.primary} />
              </View>
            ) : hasMore ? undefined : (
              <Text style={[styles.endText, { color: theme.textSecondary }]}>
                You are all caught up
              </Text>
            )
          }
        />
      )}

      {statusType ? (
        <ContributeModal
          visible={contributing}
          onClose={() => setContributing(false)}
          statusId={id}
          sparkType={statusType}
          onContributed={handleContributed}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerInner: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    maxWidth: CONTENT_MAX_WIDTH,
    paddingBottom: 10,
    paddingHorizontal: 12,
    paddingTop: 8,
    width: '100%',
    alignSelf: 'center',
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  headerText: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
  },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 10,
    justifyContent: 'center',
    padding: 28,
  },
  loadingText: {
    fontSize: 13,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 13,
    textAlign: 'center',
  },
  retryBtn: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptyContributeBtn: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 6,
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  emptyContributeText: {
    color: Brand.colors.primaryForeground,
    fontSize: 14,
    fontWeight: '700',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
  },
  listContent: {
    padding: 12,
    paddingBottom: 28,
  },
  gridCell: {
    padding: 4,
  },
  card: {
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
  },
  imageWrap: {
    aspectRatio: 1,
    width: '100%',
    overflow: 'hidden',
  },
  image: {
    aspectRatio: 1,
    width: '100%',
  },
  imagePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioPoster: {
    aspectRatio: 1,
    width: '100%',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  durationText: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    fontSize: 11,
    fontWeight: '600',
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  cardFooter: {
    flexDirection: 'row',
    gap: 6,
    padding: 6,
    alignItems: 'center',
  },
  cardAuthorWrap: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  cardAuthor: {
    fontSize: 12,
    fontWeight: '700',
  },
  cardMeta: {
    fontSize: 10,
  },
  footerLoader: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  endText: {
    fontSize: 12,
    paddingVertical: 12,
    textAlign: 'center',
  },
});
