import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import {
  deletePost,
  listPosts,
  listMyPosts,
  togglePostLike,
} from '@/services/api/posts.api';
import type { Post, PublicUser } from '@/types/chat';
import { AvatarBadge } from './AvatarBadge';

type PostsPanelProps = {
  currentUser: PublicUser | null;
  onCreatePost?: () => void;
};

const PAGE_SIZE = 20;

export function PostsPanel({
  currentUser,
  onCreatePost,
}: PostsPanelProps) {
  const theme = useTheme();
  const [items, setItems] = useState<Post[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'all' | 'mine'>('all');

  const feedSeqRef = useRef(0);

  const fetchPosts = useCallback(
    async (mine: boolean, isRefresh = false) => {
      const seq = ++feedSeqRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await (mine ? listMyPosts : listPosts)({
          page: 1,
          limit: PAGE_SIZE,
        });
        if (seq !== feedSeqRef.current) return;
        setItems(res.items);
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
      } catch (err) {
        if (seq !== feedSeqRef.current) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load posts'
        );
      } finally {
        if (seq === feedSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    const seq = ++feedSeqRef.current;
    void (viewMode === 'mine' ? listMyPosts : listPosts)({
      page: 1,
      limit: PAGE_SIZE,
    })
      .then((res) => {
        if (!active || seq !== feedSeqRef.current) return;
        setItems(res.items);
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
        setError(null);
      })
      .catch((err) => {
        if (!active || seq !== feedSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Failed to load posts');
      })
      .finally(() => {
        if (active && seq === feedSeqRef.current) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [viewMode]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || page >= totalPages) return;
    const seq = feedSeqRef.current;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const res = await (viewMode === 'mine' ? listMyPosts : listPosts)({
        page: nextPage,
        limit: PAGE_SIZE,
      });
      if (seq !== feedSeqRef.current) return;
      setItems((prev) => [...prev, ...res.items]);
      setPage(res.pagination.page);
      setTotalPages(res.pagination.totalPages);
    } catch {
      // Non-fatal pagination error
    } finally {
      if (seq === feedSeqRef.current) {
        setLoadingMore(false);
      }
    }
  }, [loadingMore, page, totalPages, viewMode]);

  const handleToggleLike = async (post: Post) => {
    try {
      const res = await togglePostLike(post.id);
      setItems((prev) =>
        prev.map((p) =>
          p.id === post.id
            ? { ...p, likedByMe: res.liked, likeCount: res.likeCount }
            : p
        )
      );
    } catch {
      // Non-fatal — optimistic revert handled by server response
    }
  };

  const handleDeletePost = (post: Post) => {
    Alert.alert('Delete Post?', 'This will permanently remove your post.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void deletePost(post.id)
            .then(() => {
              setItems((prev) => prev.filter((p) => p.id !== post.id));
            })
            .catch(() => {});
        },
      },
    ]);
  };

  const formatRelativeTime = useCallback((isoString: string): string => {
    const diffMs = Date.now() - new Date(isoString).getTime();
    const mins = Math.max(0, Math.floor(diffMs / 60_000));
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
  }, []);

  const renderItem = ({ item }: { item: Post }) => {
    const isMine = item.userId === currentUser?.id;
    return (
      <View style={[styles.postCard, { backgroundColor: theme.card }]}>
        <View style={styles.postHeader}>
          <AvatarBadge
            uri={item.author.avatarUrl}
            name={item.author.name}
            size={32}
          />
          <View style={styles.postAuthorMeta}>
            <Text
              numberOfLines={1}
              style={[styles.postAuthorName, { color: theme.text }]}>
              {item.author.name}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.postAuthorSub, { color: theme.textSecondary }]}>
              @{item.author.username} · {formatRelativeTime(item.createdAt)}
            </Text>
          </View>
          {isMine ? (
            <Pressable
              accessibilityLabel="Delete post"
              onPress={() => handleDeletePost(item)}
              style={styles.postMenuBtn}>
              <SymbolView
                name={{
                  ios: 'ellipsis',
                  android: 'more_vert',
                  web: 'more_vert',
                }}
                size={18}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          ) : null}
        </View>

        {item.content ? (
          <View style={styles.postContentWrap}>
            <Text
              numberOfLines={4}
              style={[styles.postContent, { color: theme.text }]}>
              {item.content}
            </Text>
          </View>
        ) : null}

        {item.mediaUrl ? (
          <View style={styles.postMediaWrap}>
            {/* Media placeholder rendered as a styled block */}
            <View style={[styles.postMedia, { backgroundColor: theme.backgroundElement }]}>
              <SymbolView
                name={{
                  ios: 'photo.fill',
                  android: 'image',
                  web: 'image',
                }}
                size={32}
                tintColor={theme.textSecondary}
              />
            </View>
          </View>
        ) : null}

        <View style={styles.postActions}>
          <Pressable
            accessibilityLabel={item.likedByMe ? 'Unlike post' : 'Like post'}
            onPress={() => void handleToggleLike(item)}
            style={styles.postActionBtn}>
            <SymbolView
              name={{
                ios: item.likedByMe ? 'heart.fill' : 'heart',
                android: item.likedByMe ? 'favorite' : 'favorite_border',
                web: item.likedByMe ? 'favorite' : 'favorite_border',
              }}
              size={20}
              tintColor={item.likedByMe ? Brand.colors.primary : theme.textSecondary}
            />
            <Text style={[styles.postActionCount, { color: theme.textSecondary }]}>
              {item.likeCount}
            </Text>
          </Pressable>

          <Pressable
            accessibilityLabel="Comment on post"
            onPress={() => {}}
            style={styles.postActionBtn}>
            <SymbolView
              name={{
                ios: 'bubble.left',
                android: 'chat_bubble',
                web: 'chat_bubble',
              }}
              size={20}
              tintColor={theme.textSecondary}
            />
            <Text style={[styles.postActionCount, { color: theme.textSecondary }]}>
              {item.commentCount}
            </Text>
          </Pressable>

          <Pressable
            accessibilityLabel="Share post"
            onPress={() => {}}
            style={styles.postActionBtn}>
            <SymbolView
              name={{
                ios: 'arrowshape.turn.up.right',
                android: 'share',
                web: 'share',
              }}
              size={20}
              tintColor={theme.textSecondary}
            />
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.postsHeader}>
        <Text style={[styles.postsTitle, { color: theme.text }]}>
          {viewMode === 'mine' ? 'My Posts' : 'Posts'}
        </Text>
        <View style={styles.postsTabRow}>
          <Pressable
            onPress={() => setViewMode('all')}
            style={[
              styles.postsTabBtn,
              viewMode === 'all' && { backgroundColor: Brand.colors.primary },
            ]}>
            <Text
              style={[
                styles.postsTabLabel,
                {
                  color: viewMode === 'all'
                    ? Brand.colors.primaryForeground
                    : theme.textSecondary,
                },
              ]}>
              All
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setViewMode('mine')}
            style={[
              styles.postsTabBtn,
              viewMode === 'mine' && { backgroundColor: Brand.colors.primary },
            ]}>
            <Text
              style={[
                styles.postsTabLabel,
                {
                  color: viewMode === 'mine'
                    ? Brand.colors.primaryForeground
                    : theme.textSecondary,
                },
              ]}>
              Mine
            </Text>
          </Pressable>
        </View>
        {onCreatePost ? (
          <Pressable
            accessibilityLabel="Create post"
            onPress={onCreatePost}
            style={({ pressed }) => [
              styles.createPostBtn,
              { backgroundColor: Brand.colors.primary },
              pressed && { opacity: 0.85 },
            ]}>
            <SymbolView
              name={{
                ios: 'square.and.pencil',
                android: 'edit',
                web: 'edit',
              }}
              size={16}
              tintColor={Brand.colors.primaryForeground}
            />
            <Text style={styles.createPostText}>Post</Text>
          </Pressable>
        ) : null}
      </View>

      {loading && items.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} size="large" />
        </View>
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.error }]}>
            {error}
          </Text>
          <Pressable
            onPress={() => void fetchPosts(viewMode === 'mine', true)}
            style={[styles.retryBtn, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={[styles.centered, { height: 'auto' }]}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {viewMode === 'mine' ? 'No posts yet' : 'No posts to display'}
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            {viewMode === 'mine'
              ? 'Create your first post to share with the community.'
              : 'Be the first to share a post.'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          onEndReached={() => void handleLoadMore()}
          onEndReachedThreshold={0.5}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void fetchPosts(viewMode === 'mine', true)}
              tintColor={Brand.colors.primary}
            />
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={{ paddingVertical: 16 }}>
                <ActivityIndicator color={Brand.colors.primary} />
              </View>
            ) : undefined
          }
          renderItem={renderItem}
          ItemSeparatorComponent={() => <View style={styles.postSeparator} />}
          contentContainerStyle={styles.listContent}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#17232C',
  },
  postsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
  },
  postsTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  postsTabRow: {
    flexDirection: 'row',
    gap: 4,
  },
  postsTabBtn: {
    alignItems: 'center',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  postsTabLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  createPostBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    backgroundColor: Brand.colors.primary,
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  createPostText: {
    color: Brand.colors.primaryForeground,
    fontSize: 12,
    fontWeight: '700',
  },
  postCard: {
    backgroundColor: '#273A48',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#3B4B58',
    marginHorizontal: 14,
    marginBottom: 10,
    overflow: 'hidden',
  },
  postHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
  },
  postAuthorMeta: {
    flex: 1,
    minWidth: 0,
  },
  postAuthorName: {
    fontSize: 14,
    fontWeight: '700',
  },
  postAuthorSub: {
    fontSize: 11,
  },
  postMenuBtn: {
    padding: 4,
  },
  postContentWrap: {
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  postContent: {
    fontSize: 15,
    lineHeight: 22,
  },
  postMediaWrap: {
    alignSelf: 'center',
    marginHorizontal: 12,
    marginBottom: 10,
  },
  postMedia: {
    width: 200,
    height: 200,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  postActions: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#3B4B58',
  },
  postActionBtn: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingVertical: 4,
    flex: 1,
  },
  postActionCount: {
    fontSize: 11,
    fontWeight: '600',
  },
  postSeparator: {
    height: 1,
    backgroundColor: '#3B4B58',
    marginHorizontal: 14,
  },
  listContent: {
    paddingVertical: 4,
  },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
  },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginTop: 12,
  },
  retryText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
