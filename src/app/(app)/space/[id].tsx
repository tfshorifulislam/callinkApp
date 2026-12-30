import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { SafeAreaView } from 'react-native-safe-area-context';

import { EditPostModal } from '@/components/home/EditPostModal';
import {
  SearchPostItem,
  SearchPostListModals,
} from '@/components/home/SearchPostItem';
import { StatusActionSheet } from '@/components/home/StatusActionSheet';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { FeedSkeleton } from '@/components/shared/SkeletonLayouts';
import { usePostFriendships } from '@/hooks/use-post-friendships';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { ApiError } from '@/services/api/client';
import { hideFeedPost } from '@/services/api/feed.api';
import {
  setPendingCommentPost,
  subscribeCommentCountChange,
} from '@/services/api/post-comment-handoff';
import {
  getCachedSpace,
  getSpaceById,
  joinSpace,
  leaveSpace,
  listSpacePosts,
  subscribeSpaceUpdates,
} from '@/services/api/spaces.api';
import type { SpaceItem, StatusItem } from '@/types/chat';

const SPACE_POSTS_PAGE_SIZE = 10;

export default function SpaceDetailScreen() {
  const theme = useTheme();
  const router = useRouter();
  const isFocused = useIsFocused();
  const { session } = useAuth();
  const currentUser = session?.user;
  const currentUserId = currentUser?.id ?? '';
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const spaceId = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';

  const [space, setSpace] = useState<SpaceItem | null>(() =>
    spaceId ? getCachedSpace(spaceId) : null
  );
  const [spaceLoading, setSpaceLoading] = useState(!space);
  const [spaceError, setSpaceError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const [items, setItems] = useState<StatusItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [postsLoading, setPostsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);

  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [menuTarget, setMenuTarget] = useState<StatusItem | null>(null);
  const [editTarget, setEditTarget] = useState<StatusItem | null>(null);

  const authorIds = useMemo(() => items.map((p) => p.userId), [items]);
  const {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress,
    requestUnmutual,
  } = usePostFriendships({
    currentUserId,
    authorIds,
    isActive: isFocused,
  });

  const seqRef = useRef(0);
  const refreshOnFocusRef = useRef(false);

  useEffect(() => {
    return subscribeCommentCountChange((postId, commentCount) => {
      setItems((prev) =>
        prev.map((it) => (it.id === postId ? { ...it, commentCount } : it))
      );
    });
  }, []);

  useEffect(() => {
    if (!spaceId) return;
    return subscribeSpaceUpdates((updated) => {
      if (updated.id === spaceId) {
        setSpace(updated);
      }
    });
  }, [spaceId]);

  const loadSpaceAndPosts = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (!spaceId) {
        setSpaceLoading(false);
        setPostsLoading(false);
        return;
      }
      const seq = ++seqRef.current;
      if (mode === 'initial') {
        if (!getCachedSpace(spaceId)) setSpaceLoading(true);
        setPostsLoading(true);
      } else {
        setRefreshing(true);
      }
      setSpaceError(null);
      setPostsError(null);

      try {
        const [fetchedSpace, postsRes] = await Promise.all([
          getSpaceById(spaceId, { force: mode === 'refresh' }),
          listSpacePosts(spaceId, { page: 1, limit: SPACE_POSTS_PAGE_SIZE }),
        ]);
        if (seq !== seqRef.current) return;
        setSpace(fetchedSpace);
        setItems(postsRes.items);
        setPage(postsRes.pagination.page);
        setHasMore(
          postsRes.pagination.page < postsRes.pagination.totalPages
        );
      } catch (err) {
        if (seq !== seqRef.current) return;
        const msg =
          err instanceof Error ? err.message : 'Could not load Space.';
        if (!space) setSpaceError(msg);
        setPostsError(msg);
      } finally {
        if (seq === seqRef.current) {
          setSpaceLoading(false);
          setPostsLoading(false);
          setRefreshing(false);
        }
      }
    },
    [space, spaceId]
  );

  useEffect(() => {
    if (!spaceId) return;
    let active = true;
    const seq = ++seqRef.current;
    void Promise.all([
      getSpaceById(spaceId),
      listSpacePosts(spaceId, { page: 1, limit: SPACE_POSTS_PAGE_SIZE }),
    ])
      .then(([fetchedSpace, postsRes]) => {
        if (!active || seq !== seqRef.current) return;
        setSpace(fetchedSpace);
        setItems(postsRes.items);
        setPage(postsRes.pagination.page);
        setHasMore(postsRes.pagination.page < postsRes.pagination.totalPages);
        setSpaceError(null);
        setPostsError(null);
      })
      .catch((err) => {
        if (!active || seq !== seqRef.current) return;
        const msg =
          err instanceof Error ? err.message : 'Could not load Space.';
        setSpaceError(msg);
        setPostsError(msg);
      })
      .finally(() => {
        if (active && seq === seqRef.current) {
          setSpaceLoading(false);
          setPostsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [spaceId]);

  useFocusEffect(
    useCallback(() => {
      if (refreshOnFocusRef.current) {
        refreshOnFocusRef.current = false;
        void loadSpaceAndPosts('refresh');
      }
    }, [loadSpaceAndPosts])
  );

  const loadMorePosts = useCallback(async () => {
    if (!spaceId || loadingMore || !hasMore || postsLoading) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const res = await listSpacePosts(spaceId, {
        page: nextPage,
        limit: SPACE_POSTS_PAGE_SIZE,
      });
      setItems((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const uniqueNew = res.items.filter((p) => !existingIds.has(p.id));
        return [...prev, ...uniqueNew];
      });
      setPage(res.pagination.page);
      setHasMore(res.pagination.page < res.pagination.totalPages);
    } catch {
      // Keep existing loaded posts on pagination failure.
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, page, postsLoading, spaceId]);

  const performJoin = useCallback(async () => {
    if (!space || joining) return;
    setJoining(true);
    try {
      const updated = await joinSpace(space.id);
      setSpace(updated);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SPACE_JOIN_LIMIT_REACHED') {
        Alert.alert(
          'Space Limit Reached',
          'You can join up to 5 Spaces created by others (and create up to 5 of your own). Leave a Space before joining another.'
        );
      } else {
        Alert.alert(
          'Could Not Join Space',
          err instanceof Error ? err.message : 'Please try again.'
        );
      }
    } finally {
      setJoining(false);
    }
  }, [joining, space]);

  const performLeave = useCallback(async () => {
    if (!space || joining) return;
    setJoining(true);
    try {
      const updated = await leaveSpace(space.id);
      setSpace(updated);
    } catch (err) {
      Alert.alert(
        'Could Not Leave Space',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setJoining(false);
    }
  }, [joining, space]);

  const handleToggleMembership = useCallback(() => {
    if (!space || joining) return;
    if (space.isMember) {
      Alert.alert(
        `Leave ${space.name}?`,
        'You can rejoin this Space anytime.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Leave',
            style: 'destructive',
            onPress: () => void performLeave(),
          },
        ]
      );
    } else {
      void performJoin();
    }
  }, [joining, performJoin, performLeave, space]);

  const handleOpenComposer = useCallback(() => {
    if (!space) return;
    refreshOnFocusRef.current = true;
    router.push({
      pathname: '/create-post',
      params: {
        spaceId: space.id,
        spaceName: space.name,
        returnToSpace: '1',
      },
    } as never);
  }, [router, space]);

  const handleUpdateItem = useCallback((updated: StatusItem) => {
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
  }, []);

  const handleOpenComments = useCallback(
    (post: StatusItem) => {
      setPendingCommentPost(post);
      router.push({
        pathname: '/post-comments',
        params: { postId: post.id },
      } as never);
    },
    [router]
  );

  const handleHideSpacePost = useCallback((post: StatusItem) => {
    setItems((prev) => {
      const idx = prev.findIndex((s) => s.id === post.id);
      if (idx === -1) return prev;
      const next = [...prev.slice(0, idx), ...prev.slice(idx + 1)];
      void hideFeedPost(post.id).catch(() => {
        setItems((current) =>
          current.some((s) => s.id === post.id)
            ? current
            : [...current.slice(0, idx), post, ...current.slice(idx)]
        );
      });
      return next;
    });
  }, []);

  const handlePostDeleted = useCallback((statusId: string) => {
    setItems((prev) => prev.filter((s) => s.id !== statusId));
  }, []);

  const handleUserBlocked = useCallback((blockedUserId: string) => {
    setItems((prev) => prev.filter((s) => s.userId !== blockedUserId));
  }, []);

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View style={styles.headerLeft}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => router.back()}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ChevronLeft size={24} color={theme.text} strokeWidth={2.2} />
          </Pressable>
          <Text
            numberOfLines={1}
            style={[styles.headerTitle, { color: theme.text }]}
          >
            {space?.name ?? 'Space'}
          </Text>
        </View>

        {space ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={space.isMember ? 'Joined' : 'Join'}
            disabled={joining}
            onPress={handleToggleMembership}
            style={({ pressed }) => [
              styles.joinBtn,
              space.isMember
                ? {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  }
                : {
                    backgroundColor: theme.primary,
                  },
              pressed && styles.pressed,
            ]}
          >
            {joining ? (
              <ActivityIndicator
                size="small"
                color={space.isMember ? theme.text : theme.primaryForeground}
              />
            ) : (
              <Text
                style={[
                  styles.joinBtnText,
                  {
                    color: space.isMember
                      ? theme.text
                      : theme.primaryForeground,
                  },
                ]}
              >
                {space.isMember ? 'Joined' : 'Join'}
              </Text>
            )}
          </Pressable>
        ) : null}
      </View>

      {spaceLoading ? (
        <FeedSkeleton count={4} />
      ) : spaceError && !space ? (
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: theme.error }]}>
            {spaceError}
          </Text>
          <Pressable
            onPress={() => void loadSpaceAndPosts('initial')}
            style={[styles.retryBtn, { borderColor: theme.border }]}
          >
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadSpaceAndPosts('refresh')}
              tintColor={theme.primary}
            />
          }
          onEndReached={() => void loadMorePosts()}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={
            space ? (
              <View>
                <View
                  style={[styles.infoBox, { borderBottomColor: theme.border }]}
                >
                  <Text
                    style={[
                      styles.memberCount,
                      { color: theme.textSecondary },
                    ]}
                  >
                    {space.memberCount}{' '}
                    {space.memberCount === 1 ? 'member' : 'members'}
                  </Text>
                  {space.description ? (
                    <Text
                      style={[styles.description, { color: theme.text }]}
                    >
                      {space.description}
                    </Text>
                  ) : null}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Post in ${space.name}`}
                  onPress={handleOpenComposer}
                  style={({ pressed }) => [
                    styles.composerPrompt,
                    { borderBottomColor: theme.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <AvatarBadge
                    uri={currentUser?.avatarUrl ?? null}
                    name={currentUser?.name ?? 'You'}
                    size={34}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.composerPromptText,
                      { color: theme.textSecondary },
                    ]}
                  >
                    Post in {space.name}...
                  </Text>
                </Pressable>
              </View>
            ) : undefined
          }
          renderItem={({ item }) => (
            <SearchPostItem
              item={item}
              currentUserId={currentUserId}
              onUpdateItem={handleUpdateItem}
              onOpenComments={handleOpenComments}
              onOpenMedia={setMediaViewerItem}
              onShare={setShareTarget}
              onOpenMenu={setMenuTarget}
              onHidePost={handleHideSpacePost}
            />
          )}
          ListEmptyComponent={
            postsLoading ? (
              <FeedSkeleton count={3} />
            ) : postsError ? (
              <View style={styles.centerBox}>
                <Text style={[styles.errorText, { color: theme.error }]}>
                  {postsError}
                </Text>
                <Pressable
                  onPress={() => void loadSpaceAndPosts('refresh')}
                  style={[styles.retryBtn, { borderColor: theme.border }]}
                >
                  <Text style={[styles.retryText, { color: theme.text }]}>
                    Retry
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.centerBox}>
                <Text
                  style={[styles.emptyTitle, { color: theme.text }]}
                >
                  No posts yet
                </Text>
                <Text
                  style={[
                    styles.emptySub,
                    { color: theme.textSecondary },
                  ]}
                >
                  Be the first to post in {space?.name ?? 'this Space'}.
                </Text>
              </View>
            )
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={theme.primary} />
              </View>
            ) : undefined
          }
        />
      )}

      <SearchPostListModals
        mediaViewerItem={mediaViewerItem}
        onCloseMediaViewer={() => setMediaViewerItem(null)}
        shareTarget={shareTarget}
        onCloseShare={() => setShareTarget(null)}
      />

      {menuTarget ? (
        <StatusActionSheet
          target={menuTarget}
          currentUserId={currentUserId}
          friendshipStatus={friendshipByUser[menuTarget.userId]?.status}
          friendshipActing={friendshipActingIds.has(menuTarget.userId)}
          onClose={() => setMenuTarget(null)}
          onEditPost={setEditTarget}
          onHidePost={handleHideSpacePost}
          onPostDeleted={handlePostDeleted}
          onUserBlocked={handleUserBlocked}
          onUnmutual={(authorId, authorName) =>
            requestUnmutual(authorId, authorName)
          }
          onMutualAction={handleFriendshipPress}
        />
      ) : null}

      {editTarget ? (
        <EditPostModal
          visible
          post={editTarget}
          currentUserId={currentUserId}
          onClose={() => setEditTarget(null)}
          onSaved={(updated) => {
            setItems((prev) =>
              prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s))
            );
          }}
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
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  headerLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minWidth: 0,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    flexShrink: 1,
    fontSize: 18,
    fontWeight: '700',
  },
  joinBtn: {
    alignItems: 'center',
    borderRadius: 999,
    height: 32,
    justifyContent: 'center',
    minWidth: 78,
    paddingHorizontal: 16,
  },
  joinBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  infoBox: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  memberCount: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  description: {
    fontSize: 14,
    lineHeight: 20,
  },
  composerPrompt: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  composerPromptText: {
    flex: 1,
    fontSize: 14.5,
  },
  centerBox: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  emptySub: {
    fontSize: 13.5,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 14,
    textAlign: 'center',
  },
  retryBtn: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  footerLoader: {
    paddingVertical: 16,
  },
  pressed: {
    opacity: 0.72,
  },
});
