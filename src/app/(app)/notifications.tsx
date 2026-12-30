import { useFocusEffect, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { PostCommentsModal } from "@/components/home/PostCommentsModal";
import {
  NotificationItem,
  NotificationSkeletonList,
} from "@/components/notifications/NotificationItem";
import { EmptyState } from "@/components/shared/EmptyState";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import { useNotifications } from "@/providers/notifications-provider";
import type { PostCommentAuthor } from "@/services/api/comments.api";
import { isNetworkError } from "@/services/cache/offline-cache";
import { type AppNotification, baseApi } from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";

const PAGE_LIMIT = 10;

type LoadMode = "initial" | "refresh" | "more" | "mergeFirstPage";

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
  if (isNetworkError(err)) return "Check your connection and try again.";
  if (
    err instanceof Error &&
    err.message &&
    !/Request failed \(\d+\)/.test(err.message)
  ) {
    return err.message;
  }
  return "Please try again.";
}

const notificationKeyExtractor = (item: AppNotification) => item.id;

export default function NotificationsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const userId = session?.user.id ?? "";
  const { refreshUnreadCount, decrementUnreadCount, lastNewNotification } =
    useNotifications();
  const dispatch = useAppDispatch();

  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [commentsRequest, setCommentsRequest] = useState<{
    postId: string;
    commentId: string | null;
  } | null>(null);

  const itemsRef = useRef<AppNotification[]>([]);
  const loadSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const markAllDoneRef = useRef(false);
  const paginationRef = useRef({ page: 1, totalPages: 1 });
  const lastNewSeqRef = useRef(0);

  const goToStatusHome = useCallback(() => {
    router.navigate({
      pathname: "/",
      params: { homeTab: "status", homeTabAt: String(Date.now()) },
    } as never);
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        goToStatusHome();
        return true;
      });
      return () => sub.remove();
    }, [goToStatusHome]),
  );

  const updateItems = useCallback((next: AppNotification[]) => {
    const sorted = sortNotifications(next);
    itemsRef.current = sorted;
    setItems(sorted);
  }, []);

  const loadPage = useCallback(
    async (
      page: number,
      mode: LoadMode,
    ): Promise<AppNotification[] | null> => {
      if (mode === "more") {
        if (loadingMoreRef.current) return null;
        loadingMoreRef.current = true;
        setLoadingMore(true);
        setLoadMoreError(null);
      } else if (mode === "initial") {
        setLoading(true);
        setError(null);
      } else if (mode === "refresh") {
        setRefreshing(true);
        setError(null);
      }

      const seq = ++loadSeqRef.current;
      try {
        const result = await dispatch(
          baseApi.endpoints.getNotifications.initiate({
            page,
            limit: PAGE_LIMIT,
          }),
        ).unwrap();
        if (loadSeqRef.current !== seq) return null;

        setIsOffline(false);
        paginationRef.current = {
          page: result.pagination.page,
          totalPages: result.pagination.totalPages,
        };
        setHasMore(result.pagination.page < result.pagination.totalPages);

        if (mode === "more") {
          updateItems([...itemsRef.current, ...result.items]);
        } else if (mode === "mergeFirstPage") {
          updateItems([...result.items, ...itemsRef.current]);
        } else {
          updateItems(result.items);
        }
        return result.items;
      } catch (err) {
        if (loadSeqRef.current !== seq) return null;
        if (isNetworkError(err)) setIsOffline(true);
        if (mode === "more") {
          setLoadMoreError("Couldn’t load more notifications.");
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
    [dispatch, updateItems],
  );

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      markAllDoneRef.current = false;

      void (async () => {
        const fresh = await loadPage(1, "initial");
        if (cancelled || !fresh || markAllDoneRef.current) return;

        const hasUnread = fresh.some((n) => !n.readAt);
        if (!hasUnread) {
          markAllDoneRef.current = true;
          return;
        }

        markAllDoneRef.current = true;
        const startedAt = Date.now();
        try {
          await dispatch(
            baseApi.endpoints.markAllNotificationsAsRead.initiate(),
          ).unwrap();
          if (cancelled) return;
          const nowIso = new Date().toISOString();
          updateItems(
            itemsRef.current.map((n) =>
              !n.readAt && (Date.parse(n.createdAt) || 0) <= startedAt
                ? { ...n, readAt: nowIso }
                : n,
            ),
          );
          await refreshUnreadCount();
          if (cancelled) return;
          await loadPage(1, "mergeFirstPage");
        } catch {
          markAllDoneRef.current = false;
          void refreshUnreadCount();
        }
      })();

      return () => {
        cancelled = true;
        markAllDoneRef.current = false;
      };
    }, [dispatch, loadPage, refreshUnreadCount, updateItems]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active" && isOffline) {
        void loadPage(1, "refresh");
      }
    });
    return () => sub.remove();
  }, [isOffline, loadPage]);

  useEffect(() => {
    if (!lastNewNotification) return;
    if (lastNewNotification.seq === lastNewSeqRef.current) return;
    lastNewSeqRef.current = lastNewNotification.seq;
    void loadPage(1, "mergeFirstPage");
  }, [lastNewNotification, loadPage]);

  const handleItemPress = useCallback(
    (item: AppNotification) => {
      if (item.readAt) return;
      const previous = itemsRef.current;
      const nowIso = new Date().toISOString();
      updateItems(
        previous.map((n) => (n.id === item.id ? { ...n, readAt: nowIso } : n)),
      );
      decrementUnreadCount();
      void dispatch(baseApi.endpoints.markNotificationAsRead.initiate(item.id))
        .unwrap()
        .catch(() => {
          updateItems(previous);
          void refreshUnreadCount();
        });
    },
    [decrementUnreadCount, dispatch, refreshUnreadCount, updateItems],
  );

  const openActorProfile = useCallback(
    (item: AppNotification) => {
      handleItemPress(item);
      const actor = item.actor;
      if (!actor?.id || actor.id === userId) return;
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: actor.id,
          viewUsername: actor.username ?? "",
          viewName: actor.name ?? "",
          viewAvatarUrl: actor.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [handleItemPress, router, userId],
  );

  const openNotificationPost = useCallback(
    (item: AppNotification) => {
      handleItemPress(item);
      const statusId = item.status?.id;
      if (!statusId) return;
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "status",
          homeTabAt: String(Date.now()),
          focusStatusId: statusId,
          focusStatusAt: String(Date.now()),
        },
      } as never);
    },
    [handleItemPress, router],
  );

  const openNotificationComments = useCallback(
    (item: AppNotification) => {
      handleItemPress(item);
      const postId = item.postId ?? item.status?.id;
      if (!postId) return;
      setCommentsRequest({ postId, commentId: item.commentId ?? null });
    },
    [handleItemPress],
  );

  const openMentionPostAndComment = useCallback(
    (item: AppNotification) => {
      handleItemPress(item);
      const postId = item.postId ?? item.status?.id;
      if (!postId) {
        Alert.alert(
          "Post unavailable",
          "This post or comment is no longer available.",
        );
        return;
      }
      const now = String(Date.now());
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "status",
          homeTabAt: now,
          focusStatusId: postId,
          focusStatusAt: now,
          focusCommentId: item.commentId ?? "",
        },
      } as never);
    },
    [handleItemPress, router],
  );

  const handleRowItemPress = useCallback(
    (item: AppNotification) => {
      if (item.type === "follow" || item.type === "follow_back") {
        openActorProfile(item);
      } else if (item.type === "comment_mention") {
        openMentionPostAndComment(item);
      } else if (
        item.type === "post_mention" ||
        item.type === "post_repost" ||
        item.type === "post_quote_repost"
      ) {
        openNotificationPost(item);
      } else if (item.commentId) {
        openNotificationComments(item);
      } else {
        handleItemPress(item);
      }
    },
    [
      handleItemPress,
      openActorProfile,
      openMentionPostAndComment,
      openNotificationComments,
      openNotificationPost,
    ],
  );

  const handleRowOpenPost = useCallback(
    (item: AppNotification) => {
      if (item.type === "comment_mention") {
        openMentionPostAndComment(item);
      } else if (
        item.type === "post_mention" ||
        item.type === "post_repost" ||
        item.type === "post_quote_repost"
      ) {
        openNotificationPost(item);
      } else if (item.commentId) {
        openNotificationComments(item);
      } else {
        openNotificationPost(item);
      }
    },
    [openMentionPostAndComment, openNotificationComments, openNotificationPost],
  );

  const openCommentAuthorProfile = useCallback(
    (author: PostCommentAuthor) => {
      if (!author?.id || author.id === userId) return;
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: author.id,
          viewUsername: author.username ?? "",
          viewName: author.name ?? "",
          viewAvatarUrl: author.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [router, userId],
  );

  const renderNotificationItem = useCallback(
    ({ item }: { item: AppNotification }) => (
      <NotificationItem
        item={item}
        theme={theme}
        onItemPress={handleRowItemPress}
        onOpenActorProfile={openActorProfile}
        onOpenPost={handleRowOpenPost}
      />
    ),
    [theme, handleRowItemPress, openActorProfile, handleRowOpenPost],
  );

  const handleEndReached = useCallback(() => {
    if (hasMore && !loadingMoreRef.current) {
      void loadPage(paginationRef.current.page + 1, "more");
    }
  }, [hasMore, loadPage]);

  const notificationsRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={() => void loadPage(1, "refresh")}
        tintColor={theme.primary}
      />
    ),
    [refreshing, loadPage, theme.primary],
  );

  const notificationsEmpty = useMemo(
    () =>
      loaded ? (
        <EmptyState
          title="No notifications yet"
          subtitle="When someone likes your status, you’ll see it here."
          titleStyle={styles.emptyTitle}
        />
      ) : undefined,
    [loaded],
  );

  const notificationsFooter = useMemo(
    () =>
      loadingMore ? (
        <View style={styles.footer}>
          <ActivityIndicator color={theme.primary} />
        </View>
      ) : loadMoreError ? (
        <View style={styles.footer}>
          <Text style={[styles.inlineError, { color: theme.error }]}>
            {loadMoreError}
          </Text>
          <Pressable
            accessibilityLabel="Retry loading more notifications"
            hitSlop={8}
            onPress={() => void loadPage(paginationRef.current.page + 1, "more")}
            style={styles.footerRetry}
          >
            <Text style={[styles.footerRetryText, { color: theme.text }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : undefined,
    [loadingMore, loadMoreError, theme, loadPage],
  );

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={goToStatusHome}
          style={[
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <SymbolView
            name={{
              ios: "chevron.left",
              android: "arrow_back",
              web: "arrow_back",
            }}
            size={18}
            tintColor={theme.text}
          />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>Notifications</Text>
      </View>

      <OfflineBanner visible={isOffline} />

      {loading && items.length === 0 ? (
        <NotificationSkeletonList />
      ) : error && items.length === 0 ? (
        <EmptyState
          title="Couldn’t load notifications"
          subtitle={error}
          retryVariant="primary"
          onRetry={() => void loadPage(1, "refresh")}
          titleStyle={styles.emptyTitle}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={notificationKeyExtractor}
          contentContainerStyle={styles.listContent}
          initialNumToRender={8}
          windowSize={7}
          maxToRenderPerBatch={6}
          removeClippedSubviews={Platform.OS === "android"}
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
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  listContent: {
    gap: 8,
    paddingBottom: 24,
    paddingHorizontal: 14,
    paddingTop: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  inlineError: {
    fontSize: 12,
    fontWeight: "600",
    paddingHorizontal: 14,
    textAlign: "center",
  },
  footer: {
    alignItems: "center",
    gap: 4,
    paddingVertical: 16,
  },
  footerRetry: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  footerRetryText: {
    fontSize: 13,
    fontWeight: "700",
  },
});
