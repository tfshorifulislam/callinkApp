import { SymbolView } from 'expo-symbols';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  SearchPostItem,
  SearchPostListModals,
} from '@/components/home/SearchPostItem';
import { FeedSkeleton } from '@/components/shared/SkeletonLayouts';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { getHashtagPosts, SEARCH_PAGE_LIMIT } from '@/services/api/search.api';
import {
  setPendingCommentPost,
  subscribeCommentCountChange,
} from '@/services/api/post-comment-handoff';
import type { StatusItem } from '@/types/chat';

export default function HashtagScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const currentUserId = session?.user.id ?? '';
  const params = useLocalSearchParams<{ tag?: string | string[] }>();

  const rawTag = Array.isArray(params.tag) ? params.tag[0] : params.tag;
  const tag = (rawTag ?? '').replace(/^#+/, '').trim().toLowerCase();

  const [items, setItems] = useState<StatusItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);

  useEffect(() => {
    return subscribeCommentCountChange((postId, commentCount) => {
      setItems((prev) =>
        prev.map((item) => (item.id === postId ? { ...item, commentCount } : item))
      );
    });
  }, []);

  const seqRef = useRef(0);

  const fetchPage = useCallback(
    async (targetPage: number, mode: 'initial' | 'refresh' | 'more') => {
      if (!tag) {
        setLoading(false);
        return;
      }
      const seq = ++seqRef.current;
      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);
      if (mode === 'more') setLoadingMore(true);
      setError(null);

      try {
        const res = await getHashtagPosts(tag, targetPage, SEARCH_PAGE_LIMIT);
        if (seq !== seqRef.current) return;
        setItems((prev) =>
          mode === 'more' ? [...prev, ...res.items] : res.items
        );
        setPage(res.pagination.page);
        setHasMore(res.pagination.hasMore);
        setTotal(res.pagination.total);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setError(
          err instanceof Error ? err.message : 'Could not load hashtag posts.'
        );
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [tag]
  );

  useEffect(() => {
    if (!tag) return;
    let active = true;
    const seq = ++seqRef.current;
    void getHashtagPosts(tag, 1, SEARCH_PAGE_LIMIT)
      .then((res) => {
        if (!active || seq !== seqRef.current) return;
        setItems(res.items);
        setPage(res.pagination.page);
        setHasMore(res.pagination.hasMore);
        setTotal(res.pagination.total);
        setError(null);
      })
      .catch((err) => {
        if (!active || seq !== seqRef.current) return;
        setError(
          err instanceof Error ? err.message : 'Could not load hashtag posts.'
        );
      })
      .finally(() => {
        if (active && seq === seqRef.current) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [tag]);

  const handleUpdateItem = useCallback((updated: StatusItem) => {
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
  }, []);

  const handleCommentCountChange = useCallback(
    (postId: string, commentCount: number) => {
      setItems((prev) =>
        prev.map((it) => (it.id === postId ? { ...it, commentCount } : it))
      );
    },
    []
  );

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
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
          ]}
        >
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
            #{tag}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.subtitle, { color: theme.textSecondary }]}
          >
            {total} {total === 1 ? 'post' : 'posts'}
          </Text>
        </View>
      </View>

      {loading ? (
        <FeedSkeleton />
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {error}
          </Text>
          <Pressable
            onPress={() => void fetchPage(1, 'initial')}
            style={[styles.retryBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={[styles.retryText, { color: theme.primaryForeground }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          initialNumToRender={5}
          windowSize={7}
          maxToRenderPerBatch={4}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews={Platform.OS === 'android'}
          renderItem={({ item }) => (
            <SearchPostItem
              item={item}
              currentUserId={currentUserId}
              onUpdateItem={handleUpdateItem}
              onOpenComments={(target) => {
                setPendingCommentPost(target);
                router.push({
                  pathname: '/post-comments',
                  params: {
                    postId: target.id,
                    postAuthorId: target.userId,
                    initialCommentCount: String(target.commentCount ?? 0),
                  },
                } as never);
              }}
              onOpenMedia={setMediaViewerItem}
              onShare={setShareTarget}
            />
          )}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void fetchPage(1, 'refresh')}
              tintColor={theme.primary}
            />
          }
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading) {
              void fetchPage(page + 1, 'more');
            }
          }}
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator color={theme.primary} />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                No posts with #{tag}
              </Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Posts using this hashtag will appear here.
              </Text>
            </View>
          }
          contentContainerStyle={
            items.length === 0 ? styles.emptyContainer : undefined
          }
        />
      )}

      <SearchPostListModals
        mediaViewerItem={mediaViewerItem}
        onCloseMediaViewer={() => setMediaViewerItem(null)}
        shareTarget={shareTarget}
        onCloseShare={() => setShareTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  headerText: { flex: 1, minWidth: 0 },
  title: { fontSize: 18, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  centered: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: 32,
  },
  emptyContainer: { flexGrow: 1 },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 13, marginTop: 6, textAlign: 'center' },
  retryBtn: {
    borderRadius: 999,
    marginTop: 14,
    paddingHorizontal: 20,
    paddingVertical: 9,
  },
  retryText: { fontSize: 14, fontWeight: '700' },
  footerLoader: { paddingVertical: 16, alignItems: 'center' },
});
