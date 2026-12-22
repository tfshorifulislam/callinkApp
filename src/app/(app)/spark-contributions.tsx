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
import type { SparkContribution, SparkItem } from '@/types/chat';
import {
  getSpark,
  getSparkContributions,
  resolveSparkMediaUrl,
} from '@/services/api/sparks.api';
import { ContributeModal } from '@/components/home/ContributeModal';
import { StatusAudioPlayer } from '@/components/home/StatusAudioPlayer';

const CONTRIBUTIONS_PAGE_SIZE = 20;
const CONTENT_MAX_WIDTH = 560;

function formatContributionTime(iso: string): string {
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

export default function SparkContributionsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { sparkId } = useLocalSearchParams<{ sparkId: string }>();
  const id = Array.isArray(sparkId) ? sparkId[0] : sparkId;

  const [spark, setSpark] = useState<SparkItem | null>(null);
  const [items, setItems] = useState<SparkContribution[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contributing, setContributing] = useState(false);

  const cursorRef = useRef<string | null>(null);
  const hasMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);

  const applyPage = useCallback((page: Awaited<ReturnType<typeof getSparkContributions>>) => {
    setItems(page.items);
    setTotal(page.totalContributions);
    cursorRef.current = page.nextCursor;
    hasMoreRef.current = page.hasMore;
    setHasMore(page.hasMore);
  }, []);

  const loadFirstPage = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const [sparkResult, page] = await Promise.all([
          getSpark(id),
          getSparkContributions(id, { limit: CONTRIBUTIONS_PAGE_SIZE }),
        ]);
        setSpark(sparkResult);
        applyPage(page);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Could not load contributions.'
        );
      } finally {
        if (mode === 'refresh') setRefreshing(false);
        else setLoading(false);
      }
    },
    [applyPage, id]
  );

  useEffect(() => {
    if (!id) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFirstPage('initial');
  }, [id, loadFirstPage]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMoreRef.current || !cursorRef.current) {
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await getSparkContributions(id, {
        cursor: cursorRef.current,
        limit: CONTRIBUTIONS_PAGE_SIZE,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [
          ...prev,
          ...page.items.filter((item) => !seen.has(item.id)),
        ];
      });
      setTotal(page.totalContributions);
      cursorRef.current = page.nextCursor;
      hasMoreRef.current = page.hasMore;
      setHasMore(page.hasMore);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not load more contributions.'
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
    if (!spark) return;
    setContributing(true);
  }, [spark]);

  if (!id) {
    return (
      <SafeAreaView
        edges={['top', 'bottom']}
        style={[styles.screen, { backgroundColor: theme.background }]}>
        <View style={styles.centered}>
          <Text style={[styles.errorTitle, { color: theme.error }]}>
            Invalid Spark
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const audioUri = spark?.audioUrl
    ? resolveSparkMediaUrl(spark.audioUrl)
    : null;

  const summaryCaption =
    spark?.caption?.trim() || (spark?.type === 'audio' ? 'Audio Spark' : 'Image Spark');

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
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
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
            <Text numberOfLines={1} style={[styles.title, { color: theme.text }]}>
              Contributions
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.subtitle, { color: theme.textSecondary }]}>
              {spark
                ? `@${spark.author.username.replace(/^@/, "")} · ${total} total`
                : 'Loading...'}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={!spark}
            onPress={handleContributePress}
            style={({ pressed }) => [
              styles.contributeHeaderBtn,
              {
                backgroundColor: Brand.colors.primary,
                opacity: !spark ? 0.6 : pressed ? 0.85 : 1,
              },
            ]}>
            <Text style={styles.contributeHeaderText}>Contribute</Text>
          </Pressable>
        </View>
      </View>

      {spark ? (
        <View style={styles.summaryWrap}>
          <View
            style={[
              styles.sparkSummary,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}>
            <View style={styles.summaryTopRow}>
              <AvatarBadge
                uri={spark.author.avatarUrl}
                name={spark.author.name}
                size={40}
              />
              <View style={styles.summaryText}>
                <Text
                  numberOfLines={1}
                  style={[styles.summaryAuthor, { color: theme.text }]}>
                  {spark.author.name}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.summaryCaption, { color: theme.textSecondary }]}>
                  {summaryCaption}
                </Text>
              </View>
            </View>
            {audioUri ? (
              <StatusAudioPlayer
                postId={`spark-summary:${spark.id}`}
                audioUrl={audioUri}
                durationSeconds={spark.audioDurationSeconds}
                waveform={spark.audioWaveform}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      {loading && items.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
          <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
            Loading contributions...
          </Text>
        </View>
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.errorTitle, { color: theme.text }]}>
            Could not load contributions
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
            No contributions yet
          </Text>
          <Text
            numberOfLines={2}
            style={[styles.emptySub, { color: theme.textSecondary }]}>
            Add your take with a photo or audio contribution.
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
            <Text style={styles.emptyContributeText}>Contribute</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <ContributionCard contribution={item} />}
          contentContainerStyle={styles.listContent}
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

      <ContributeModal
        visible={contributing}
        onClose={() => setContributing(false)}
        sparkId={id}
        sparkType={spark?.type ?? 'image'}
        onContributed={handleContributed}
      />
    </SafeAreaView>
  );
}

function ContributionCard({
  contribution,
}: {
  contribution: SparkContribution;
}) {
  const theme = useTheme();
  const imageUri = resolveSparkMediaUrl(contribution.imageUrl);
  const audioUri = resolveSparkMediaUrl(contribution.audioUrl);
  const isAudio = contribution.type === 'audio';

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}>
      <View style={styles.cardHeader}>
        <AvatarBadge
          uri={contribution.author.avatarUrl}
          name={contribution.author.name}
          size={36}
        />
        <View style={styles.cardAuthorWrap}>
          <Text
            numberOfLines={1}
            style={[styles.cardAuthor, { color: theme.text }]}>
            {contribution.author.name}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.cardMeta, { color: theme.textSecondary }]}>
            @{contribution.author.username.replace(/^@/, "")} ·{' '}
            {formatContributionTime(contribution.createdAt)}
          </Text>
        </View>
      </View>

{isAudio ? (
  <View
    style={[
      styles.audioPoster,
      { backgroundColor: theme.backgroundElement },
    ]}>
    {audioUri ? (
      <StatusAudioPlayer
        postId={`contribution:${contribution.id}`}
        audioUrl={audioUri}
        durationSeconds={contribution.audioDurationSeconds}
        waveform={contribution.audioWaveform}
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
    </View>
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
  contributeHeaderBtn: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  contributeHeaderText: {
    color: Brand.colors.primaryForeground,
    fontSize: 13,
    fontWeight: '700',
  },
  summaryWrap: {
    alignItems: 'center',
    marginTop: 12,
    width: '100%',
  },
  sparkSummary: {
    borderWidth: 1,
    marginHorizontal: 12,
    maxWidth: CONTENT_MAX_WIDTH,
    padding: 14,
    width: '100%',
  },
  summaryTopRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 10,
  },
  summaryText: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  summaryAuthor: {
    fontSize: 14,
    fontWeight: '700',
  },
  summaryCaption: {
    fontSize: 13,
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
    alignItems: 'center',
  },
  card: {
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 12,
    overflow: 'hidden',
    maxWidth: CONTENT_MAX_WIDTH,
    width: '100%',
  },
  cardHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  cardAuthorWrap: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  cardAuthor: {
    fontSize: 14,
    fontWeight: '700',
  },
  cardMeta: {
    fontSize: 11,
  },
  imageWrap: {
    marginTop: 10,
    width: '100%',
  },
  image: {
    aspectRatio: 1,
    width: '100%',
  },
  imagePlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 180,
  },
  audioPoster: {
    marginTop: 10,
    overflow: 'hidden',
    paddingHorizontal: 16,
    paddingVertical: 16,
    alignItems: 'center',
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