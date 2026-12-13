import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { OfflineBanner } from '@/components/shared/OfflineBanner';
import { ManagedRemoteImage } from '@/components/shared/ManagedRemoteImage';
import { PostCommentsModal } from '@/components/home/PostCommentsModal';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { useNotifications } from '@/providers/notifications-provider';
import {
  getNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  type AppNotification,
} from '@/services/api/notifications.api';
import { resolveStatusMediaUrl } from '@/services/api/statuses.api';
import type { PostCommentAuthor } from '@/services/api/comments.api';
import {
  getMemoryCachedNotifications,
  isNetworkError,
  loadCachedNotifications,
  runDeduped,
  saveCachedNotifications,
} from '@/services/cache/offline-cache';

const PAGE_LIMIT = 20;

type LoadMode = 'initial' | 'refresh' | 'more' | 'mergeFirstPage';

function formatRelativeTime(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  const diffMs = Date.now() - time;
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(time).toLocaleDateString();
}

function sortNotifications(items: AppNotification[]): AppNotification[] {
  const seen = new Set<string>();
  const deduped = items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return deduped.sort((a, b) => {
    const diff =
      (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0);
    return diff !== 0 ? diff : b.id.localeCompare(a.id);
  });
}

function displayError(err: unknown): string {
  if (isNetworkError(err)) return 'Check your connection and try again.';
  if (
    err instanceof Error &&
    err.message &&
    !/Request failed \(\d+\)/.test(err.message)
  ) {
    return err.message;
  }
  return 'Please try again.';
}

type NotificationThemeColors = ReturnType<typeof useTheme>;

function NotificationThumbnail({
  status,
  theme,
}: {
  status: AppNotification['status'];
  theme: NotificationThemeColors;
}) {
    if (!status) {
      return (
        <View
          style={[
            styles.thumb,
            styles.thumbFallback,
            { backgroundColor: theme.backgroundElement, borderColor: theme.border },
          ]}>
          <SymbolView
            name={{ ios: 'photo', android: 'image', web: 'image' }}
            size={18}
            tintColor={theme.textSecondary}
          />
        </View>
      );
    }

    const thumbUri = resolveStatusMediaUrl(
      status.thumbnailUrl || (status.type === 'image' ? status.mediaUrl : null)
    );
    if (thumbUri) {
      return (
        <ManagedRemoteImage
          cacheKey={`status-image:${status.id}`}
          url={thumbUri}
          scope="status"
          style={styles.thumb}
        />
      );
    }

    if (status.type === 'video') {
      return (
        <View
          style={[
            styles.thumb,
            styles.thumbFallback,
            { backgroundColor: theme.backgroundElement, borderColor: theme.border },
          ]}>
          <SymbolView
            name={{ ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' }}
            size={18}
            tintColor={theme.text}
          />
        </View>
      );
    }

    return (
      <View
        style={[
          styles.thumb,
          styles.thumbFallback,
          { backgroundColor: theme.backgroundElement, borderColor: theme.border },
        ]}>
        <Text
          numberOfLines={3}
          style={[styles.thumbText, { color: theme.text }]}>
          {status.text?.trim() || 'Status'}
        </Text>
      </View>
    );
}

type NotificationRowProps = {
  item: AppNotification;
  theme: NotificationThemeColors;
  onItemPress: (item: AppNotification) => void;
  onOpenActorProfile: (item: AppNotification) => void;
  onOpenPost: (item: AppNotification) => void;
};

const NotificationRow = memo(function NotificationRow({
  item,
  theme,
  onItemPress,
  onOpenActorProfile,
  onOpenPost,
}: NotificationRowProps) {
    const unread = !item.readAt;
    const actorName = item.actor?.name || 'Someone';
    const actionText =
      item.type === 'status_like'
        ? 'liked your status'
        : item.type === 'post_comment'
          ? 'commented on your status'
          : item.type === 'comment_reply'
            ? 'replied to your comment'
            : item.type === 'comment_mention'
              ? 'mentioned you in a comment'
              : 'reacted to your status';
    const subText = item.actor?.username
      ? `@${item.actor.username} ${actionText}`
      : actionText;
    const restText = item.actor?.username ? ` ${actionText}` : actionText;

    return (
      <View
        style={[
          styles.rowCard,
          {
            backgroundColor: unread ? theme.backgroundSelected : theme.card,
            borderColor: theme.border,
          },
        ]}>
        {/* Sender avatar/name/username -> sender profile. The inner
            pressables win the touch over the meta mark-read pressable;
            each nav handler also marks the notification read. */}
        <Pressable
          accessibilityLabel={`View profile of ${actorName}`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => onOpenActorProfile(item)}>
          <AvatarBadge
            uri={item.actor?.avatarUrl}
            name={actorName}
            size={44}
          />
        </Pressable>
        <Pressable
          accessibilityLabel={`${actorName} ${subText}`}
          accessibilityRole="button"
          onPress={() => onItemPress(item)}
          style={({ pressed }) => [
            styles.meta,
            pressed && unread ? styles.pressed : null,
          ]}>
          <View style={styles.nameRow}>
            <Pressable
              accessibilityLabel={`View profile of ${actorName}`}
              accessibilityRole="button"
              hitSlop={2}
              onPress={() => onOpenActorProfile(item)}>
              <Text
                numberOfLines={1}
                style={[styles.name, { color: theme.text }]}>
                {actorName}
              </Text>
            </Pressable>
            {unread ? (
              <View
                style={[
                  styles.unreadDot,
                  { backgroundColor: Brand.colors.primary },
                ]}
              />
            ) : null}
          </View>
          <View style={styles.subRow}>
            {item.actor?.username ? (
              <Pressable
                accessibilityLabel={`View profile of ${actorName}`}
                accessibilityRole="button"
                hitSlop={2}
                onPress={() => onOpenActorProfile(item)}>
                <Text
                  numberOfLines={1}
                  style={[styles.sub, { color: theme.textSecondary }]}>
                  @{item.actor.username}
                </Text>
              </Pressable>
            ) : null}
            <Text
              numberOfLines={1}
              style={[styles.sub, { color: theme.textSecondary }]}>
              {restText}
            </Text>
          </View>
          <Text style={[styles.time, { color: theme.textSecondary }]}>
            {formatRelativeTime(item.createdAt)}
          </Text>
        </Pressable>
        {item.status?.id ? (
          <Pressable
            accessibilityLabel="Open post"
            accessibilityRole="button"
            onPress={() => onOpenPost(item)}>
            {<NotificationThumbnail status={item.status} theme={theme} />}
          </Pressable>
        ) : (
          <NotificationThumbnail status={item.status} theme={theme} />
        )}
      </View>
    );
});

const notificationKeyExtractor = (item: AppNotification) => item.id;

export default function NotificationsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const {
    refreshUnreadCount,
    decrementUnreadCount,
    lastNewNotification,
  } = useNotifications();

  // Tier 1 (RAM) seed; the focus effect applies tier 2 (disk) and then
  // revalidates from the API (including the mark-all-read reconcile).
  const [items, setItems] = useState<AppNotification[]>(
    () => getMemoryCachedNotifications(userId) ?? []
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const itemsRef = useRef<AppNotification[]>([]);
  const loadSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const markAllDoneRef = useRef(false);
  const paginationRef = useRef({ page: 1, totalPages: 1 });
  const lastNewSeqRef = useRef(0);

  // Hardware back goes straight to Status Home (never Messages, never
  // exits). Registered only while this screen is focused so it cannot
  // fight the home screen's own back handling underneath the stack.
  const goToStatusHome = useCallback(() => {
    router.navigate({
      pathname: '/',
      params: { homeTab: 'status', homeTabAt: String(Date.now()) },
    } as never);
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        goToStatusHome();
        return true;
      });
      return () => sub.remove();
    }, [goToStatusHome])
  );

  const updateItems = useCallback(
    (next: AppNotification[]) => {
      const sorted = sortNotifications(next);
      itemsRef.current = sorted;
      setItems(sorted);
      if (userId) {
        void saveCachedNotifications(userId, sorted);
      }
    },
    [userId]
  );

  const loadPage = useCallback(
    async (page: number, mode: LoadMode): Promise<AppNotification[] | null> => {
      if (mode === 'more') {
        if (loadingMoreRef.current) return null;
        loadingMoreRef.current = true;
        setLoadingMore(true);
        setLoadMoreError(null);
      } else if (mode === 'initial') {
        setLoading(true);
        setError(null);
      } else if (mode === 'refresh') {
        setRefreshing(true);
        setError(null);
      }

      const seq = ++loadSeqRef.current;
      try {
        const result = await runDeduped(
          `notifications:${page}:${PAGE_LIMIT}`,
          () => getNotifications(page, PAGE_LIMIT)
        );
        if (loadSeqRef.current !== seq) return null;

        setIsOffline(false);
        paginationRef.current = {
          page: result.pagination.page,
          totalPages: result.pagination.totalPages,
        };
        setHasMore(result.pagination.page < result.pagination.totalPages);

        if (mode === 'more') {
          updateItems([...itemsRef.current, ...result.items]);
        } else if (mode === 'mergeFirstPage') {
          updateItems([...result.items, ...itemsRef.current]);
        } else {
          updateItems(result.items);
        }
        return result.items;
      } catch (err) {
        if (loadSeqRef.current !== seq) return null;
        if (isNetworkError(err)) setIsOffline(true);
        if (mode === 'more') {
          setLoadMoreError('Couldn’t load more notifications.');
        } else if (itemsRef.current.length === 0) {
          setError(displayError(err));
        }
        return null;
      } finally {
        if (loadSeqRef.current === seq) {
          setLoading(false);
          setRefreshing(false);
          loadingMoreRef.current = false;
          setLoadingMore(false);
          setLoaded(true);
        }
      }
    },
    [updateItems]
  );

  // On focus: show cached notifications instantly (offline), fetch the
  // server list, then mark everything read exactly once for this focus.
  // The local read-marking only applies to notifications that existed
  // when mark-all-read started, and the final merge + authoritative
  // unread-count refresh reconcile anything that arrived in between.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      markAllDoneRef.current = false;

      void (async () => {
        if (itemsRef.current.length === 0 && userId) {
          const cached = await loadCachedNotifications(userId);
          if (!cancelled && cached.length > 0) {
            updateItems(cached);
            setLoaded(true);
          }
        }

        const fresh = await loadPage(1, 'initial');
        if (cancelled || !fresh) return;
        if (markAllDoneRef.current) return;

        const hasUnread = fresh.some((n) => !n.readAt);
        if (!hasUnread) {
          markAllDoneRef.current = true;
          return;
        }

        markAllDoneRef.current = true;
        const startedAt = Date.now();
        try {
          await markAllNotificationsAsRead();
          if (cancelled) return;
          const nowIso = new Date().toISOString();
          updateItems(
            itemsRef.current.map((n) =>
              !n.readAt && (Date.parse(n.createdAt) || 0) <= startedAt
                ? { ...n, readAt: nowIso }
                : n
            )
          );
          await refreshUnreadCount();
          if (cancelled) return;
          await loadPage(1, 'mergeFirstPage');
        } catch {
          // Not marked read on the server: keep the server state locally
          // and retry on the next focus/refresh.
          markAllDoneRef.current = false;
          void refreshUnreadCount();
        }
      })();

      return () => {
        cancelled = true;
        markAllDoneRef.current = false;
      };
    }, [loadPage, refreshUnreadCount, updateItems, userId])
  );

  // Realtime: reconcile the first page when a new notification arrives
  // while this page is open (the socket payload carries no actor/status
  // display data, so the full item comes from the list endpoint).
  useEffect(() => {
    if (!lastNewNotification) return;
    if (lastNewNotification.seq === lastNewSeqRef.current) return;
    lastNewSeqRef.current = lastNewNotification.seq;
    void loadPage(1, 'mergeFirstPage');
  }, [lastNewNotification, loadPage]);

  const handleItemPress = useCallback(
    (item: AppNotification) => {
      if (item.readAt) return;
      const previous = itemsRef.current;
      const nowIso = new Date().toISOString();
      updateItems(
        previous.map((n) => (n.id === item.id ? { ...n, readAt: nowIso } : n))
      );
      decrementUnreadCount();
      void markNotificationAsRead(item.id).catch(() => {
        updateItems(previous);
        void refreshUnreadCount();
      });
    },
    [decrementUnreadCount, refreshUnreadCount, updateItems]
  );

  // Sender taps (avatar/name/username) open that sender's profile in the
  // home shell via the existing viewUser* navigation (same contract the
  // Mutual screen and Status author taps use). Never the signed-in user.
  // The tap also marks the notification read (existing row behavior).
  const openActorProfile = useCallback(
    (item: AppNotification) => {
      handleItemPress(item);
      const actor = item.actor;
      if (!actor?.id || actor.id === userId) return;
      router.navigate({
        pathname: '/',
        params: {
          homeTab: 'profile',
          viewUserId: actor.id,
          viewUsername: actor.username ?? '',
          viewName: actor.name ?? '',
          viewAvatarUrl: actor.avatarUrl ?? '',
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [handleItemPress, router, userId]
  );

  // Post-preview taps open the exact post (status.id) pinned at the top
  // of the Status feed via the home shell's focusStatus* params.
  const openNotificationPost = useCallback(
    (item: AppNotification) => {
      handleItemPress(item);
      const statusId = item.status?.id;
      if (!statusId) return;
      router.navigate({
        pathname: '/',
        params: {
          homeTab: 'status',
          homeTabAt: String(Date.now()),
          focusStatusId: statusId,
          focusStatusAt: String(Date.now()),
        },
      } as never);
    },
    [handleItemPress, router]
  );

  // Comment notifications (post_comment / comment_reply / comment_mention)
  // deep-link straight into the post's comments, highlighting the exact
  // comment when the payload carries one.
  const [commentsRequest, setCommentsRequest] = useState<{
    postId: string;
    commentId: string | null;
  } | null>(null);

  const openNotificationComments = useCallback(
    (item: AppNotification) => {
      handleItemPress(item);
      const postId = item.postId ?? item.status?.id;
      if (!postId) return;
      setCommentsRequest({ postId, commentId: item.commentId ?? null });
    },
    [handleItemPress]
  );

  const handleRowItemPress = useCallback(
    (item: AppNotification) => {
      if (item.commentId) {
        openNotificationComments(item);
      } else {
        handleItemPress(item);
      }
    },
    [handleItemPress, openNotificationComments]
  );

  const handleRowOpenPost = useCallback(
    (item: AppNotification) => {
      if (item.commentId) {
        openNotificationComments(item);
      } else {
        openNotificationPost(item);
      }
    },
    [openNotificationComments, openNotificationPost]
  );

  const openCommentAuthorProfile = useCallback(
    (author: PostCommentAuthor) => {
      if (!author?.id || author.id === userId) return;
      router.navigate({
        pathname: '/',
        params: {
          homeTab: 'profile',
          viewUserId: author.id,
          viewUsername: author.username ?? '',
          viewName: author.name ?? '',
          viewAvatarUrl: author.avatarUrl ?? '',
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [router, userId]
  );



  const renderSkeleton = () => (
    <View style={styles.skeletonList}>
      {Array.from({ length: 6 }).map((_, index) => (
        <View
          key={index}
          style={[
            styles.rowCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View
            style={[
              styles.skeletonAvatar,
              { backgroundColor: theme.backgroundElement },
            ]}
          />
          <View style={styles.skeletonMeta}>
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: '55%' },
              ]}
            />
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: '35%' },
              ]}
            />
          </View>
          <View
            style={[
              styles.skeletonThumb,
              { backgroundColor: theme.backgroundElement },
            ]}
          />
        </View>
      ))}
    </View>
  );

  const renderNotificationItem = useCallback(
    ({ item }: { item: AppNotification }) => (
      <NotificationRow
        item={item}
        theme={theme}
        onItemPress={handleRowItemPress}
        onOpenActorProfile={openActorProfile}
        onOpenPost={handleRowOpenPost}
      />
    ),
    [theme, handleRowItemPress, openActorProfile, handleRowOpenPost]
  );

  const handleEndReached = useCallback(() => {
    if (hasMore && !loadingMoreRef.current) {
      void loadPage(paginationRef.current.page + 1, 'more');
    }
  }, [hasMore, loadPage]);

  const notificationsRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={() => void loadPage(1, 'refresh')}
        tintColor={Brand.colors.primary}
      />
    ),
    [refreshing, loadPage]
  );

  const notificationsEmpty = useMemo(
    () =>
      loaded ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            No notifications yet
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            When someone likes your status, you’ll see it here.
          </Text>
        </View>
      ) : undefined,
    [loaded, theme]
  );

  const notificationsFooter = useMemo(
    () =>
      loadingMore ? (
        <View style={styles.footer}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : loadMoreError ? (
        <View style={styles.footer}>
          <Text style={[styles.inlineError, { color: theme.error }]}>
            {loadMoreError}
          </Text>
          <Pressable
            accessibilityLabel="Retry loading more notifications"
            hitSlop={8}
            onPress={() => void loadPage(paginationRef.current.page + 1, 'more')}
            style={styles.footerRetry}>
            <Text style={[styles.footerRetryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : undefined,
    [loadingMore, loadMoreError, theme, loadPage]
  );

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={() => goToStatusHome()}
          style={[
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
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
        <Text style={[styles.title, { color: theme.text }]}>Notifications</Text>
      </View>

      <OfflineBanner visible={isOffline} />

      {loading && items.length === 0 ? (
        renderSkeleton()
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            Couldn’t load notifications
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>{error}</Text>
          <Pressable
            onPress={() => void loadPage(1, 'refresh')}
            style={[
              styles.retryButton,
              {
                backgroundColor: Brand.colors.primary,
                borderColor: theme.border,
              },
            ]}>
            <Text
              style={[
                styles.retryButtonText,
                { color: Brand.colors.primaryForeground },
              ]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={notificationKeyExtractor}
          contentContainerStyle={styles.listContent}
          initialNumToRender={8}
          windowSize={7}
          maxToRenderPerBatch={6}
          removeClippedSubviews={Platform.OS === 'android'}
          renderItem={renderNotificationItem}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.4}
          refreshControl={notificationsRefreshControl}
          ListEmptyComponent={notificationsEmpty}
          ListFooterComponent={notificationsFooter}
        />
      )}
      <PostCommentsModal
        visible={Boolean(commentsRequest)}
        postId={commentsRequest?.postId ?? null}
        focusCommentId={commentsRequest?.commentId ?? null}
        onClose={() => setCommentsRequest(null)}
        onAuthorPress={openCommentAuthorProfile}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  listContent: {
    gap: 8,
    paddingBottom: 24,
    paddingHorizontal: 14,
    paddingTop: 4,
  },
  rowCard: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  meta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  nameRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  name: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  unreadDot: {
    borderRadius: 999,
    height: 8,
    width: 8,
  },
  sub: {
    fontSize: 13,
  },
  subRow: {
    alignItems: 'center',
    flexDirection: 'row',
    minWidth: 0,
  },
  pressed: {
    opacity: 0.85,
  },
  time: {
    fontSize: 11,
    fontWeight: '600',
  },
  thumb: {
    borderRadius: 10,
    height: 44,
    width: 44,
  },
  thumbFallback: {
    alignItems: 'center',
    borderWidth: 1,
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: 4,
  },
  thumbText: {
    fontSize: 9,
    fontWeight: '600',
    textAlign: 'center',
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
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 9,
  },
  retryButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  inlineError: {
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 14,
    textAlign: 'center',
  },
  footer: {
    alignItems: 'center',
    gap: 4,
    paddingVertical: 16,
  },
  footerRetry: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  footerRetryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  skeletonList: {
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 4,
  },
  skeletonAvatar: {
    borderRadius: 22,
    height: 44,
    width: 44,
  },
  skeletonMeta: {
    flex: 1,
    gap: 8,
  },
  skeletonBar: {
    borderRadius: 999,
    height: 10,
  },
  skeletonThumb: {
    borderRadius: 10,
    height: 44,
    width: 44,
  },
});
