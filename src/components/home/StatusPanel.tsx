import { useRouter } from "expo-router";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { EditPostModal } from "@/components/home/EditPostModal";
import { RepostModal } from "@/components/home/RepostModal";
import {
  setPendingCommentPost,
  subscribeCommentCountChange,
} from "@/services/api/post-comment-handoff";
import { ShareStatusModal } from "@/components/home/ShareStatusModal";
import { StatusActionSheet } from "@/components/home/StatusActionSheet";
import { StatusCard } from "@/components/home/StatusCard";
import {
  StatusComposerPrompt,
  StatusHeader,
} from "@/components/home/StatusHeader";
import {
  statusAudioKey,
  statusImageKey,
  statusVideoKey,
  statusVideoThumbKey,
} from "@/components/home/StatusMedia";
import { getCachedMediaUriSync } from "@/services/cache/offline-cache";
import { EmptyState } from "@/components/shared/EmptyState";
import { FeedSkeleton } from "@/components/shared/SkeletonLayouts";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import {
  areStringSetsEqual,
  reconcileMountedVideoIds,
  shouldDeferVideoMountForScrollRestore,
} from "@/components/shared/video/video-transition-state";
import { useStatusFeed } from "@/hooks/use-status-feed";
import { useTheme } from "@/hooks/use-theme";
import { setProfilePostsScrollOffset } from "@/services/cache/profile-posts-cache";
import { resolveStatusMediaUrl } from "@/services/api/statuses.api";
import type { Chat, StatusAuthor, StatusItem } from "@/types/chat";

const FEED_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 60 };
const MOUNTED_VIDEO_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 1 };
const statusKeyExtractor = (item: StatusItem) => item.id;

export type StatusPanelProps = {
  currentUserId: string;
  chats: Chat[];
  /** Bump after a new post is created to refresh the feed. */
  refreshKey?: number;
  /** Bump when the active Home/Status tab is reselected to scroll to top and refresh. */
  reselectKey?: number;
  /** Connectivity signal from the home shell (socket/API failures). */
  isOffline?: boolean;
  /** Search-results mode: show posts authored by these users only. */
  authorFilterUserIds?: string[];
  /** Saved-posts mode: show posts bookmarked by the authenticated user. */
  savedMode?: boolean;
  /** Reposts mode: show posts reposted by the target (or authenticated) user. */
  repostsMode?: boolean;
  /** Target user ID when viewing another user's Reposts tab. */
  repostsUserId?: string;
  /** Hide the built-in feed header (used by profile & search results pages). */
  hideFeedHeader?: boolean;
  /** External header rendered as the list header (e.g. ProfileInfo). */
  listHeaderComponent?: ReactElement;
  onOpenAuthorProfile?: (author: StatusAuthor) => void;
  focusStatus?: { id: string; nonce: string; commentId?: string } | null;
  isPaneActive?: boolean;
  onOpenMedia?: (item: StatusItem) => void;
  onOpenComposer?: () => void;
  onAuthorTotalCount?: (total: number) => void;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

function StatusPanelInner({
  currentUserId,
  chats,
  refreshKey,
  reselectKey,
  isOffline: isOfflineProp,
  authorFilterUserIds,
  savedMode = false,
  repostsMode = false,
  repostsUserId,
  hideFeedHeader,
  listHeaderComponent,
  onOpenAuthorProfile,
  focusStatus,
  isPaneActive = true,
  onOpenMedia,
  onOpenComposer,
  onAuthorTotalCount,
  onScroll,
}: StatusPanelProps) {
  const theme = useTheme();
  const router = useRouter();

  const [menuTarget, setMenuTarget] = useState<StatusItem | null>(null);
  const [editTarget, setEditTarget] = useState<StatusItem | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [repostTarget, setRepostTarget] = useState<StatusItem | null>(null);

  const handleFocusComments = useCallback(
    (target: {
      postId: string;
      postAuthorId?: string;
      focusCommentId?: string | null;
    }) => {
      router.push({
        pathname: "/post-comments",
        params: {
          postId: target.postId,
          postAuthorId: target.postAuthorId ?? "",
          focusCommentId: target.focusCommentId ?? "",
        },
      } as never);
    },
    [router],
  );

  const {
    authorFilterKey,
    isAuthorFilterMode,
    singleAuthorId,
    initialScrollOffset,
    feedListRef,
    items,
    loading,
    loadingMore,
    refreshing,
    error,
    ownProfile,
    activeVideoId,
    activeAudioId,
    videoAspectRatios,
    videoMuted,
    isAppActive,
    effectiveOffline,
    localMedia,
    mediaChecked,
    friendshipByUser,
    friendshipActingIds,
    handlePostFriendshipPress,
    requestUnmutual,
    fetchStatuses,
    handleLoadMore,
    handleViewableItemsChanged,
    handleToggleLike,
    handleToggleSave,
    handleRepost,
    handleQuoteRepost,
    handleUndoRepost,
    handleHideFeedPost,
    handleFeedFeedback,
    handlePollUpdated,
    removeStatusLocal,
    removeAuthorStatusesLocal,
    handleCommentCountChange,
    toggleVideoMute,
    syncMountedVideoIds,
    flushPendingLocalVideo,
    handleAudioPlaybackStart,
    handleVideoAspectRatio,
  } = useStatusFeed({
    currentUserId,
    authorFilterUserIds,
    savedMode,
    repostsMode,
    repostsUserId,
    refreshKey,
    reselectKey,
    isOfflineProp,
    isPaneActive,
    focusStatus,
    onFocusComments: handleFocusComments,
    onAuthorTotalCount,
  });

  const [restoredScrollForAuthor, setRestoredScrollForAuthor] = useState<
    string | null
  >(null);
  const isRestoringInitialScroll = shouldDeferVideoMountForScrollRestore({
    singleAuthorId,
    initialScrollOffset,
    restoredAuthorId: restoredScrollForAuthor,
    itemCount: items.length,
  });
  const effectivePaneActive = isPaneActive && !isRestoringInitialScroll;

  const [mountedVideoIds, setMountedVideoIds] = useState<Set<string>>(
    () => new Set(),
  );
  const prevMountedVideoIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    syncMountedVideoIds(mountedVideoIds);
    for (const id of prevMountedVideoIdsRef.current) {
      if (!mountedVideoIds.has(id)) {
        flushPendingLocalVideo(id);
      }
    }
    prevMountedVideoIdsRef.current = mountedVideoIds;
  }, [mountedVideoIds, syncMountedVideoIds, flushPendingLocalVideo]);
  const visibleVideoIdsRef = useRef<Set<string>>(new Set());
  const activeVideoIdRef = useRef<string | null>(activeVideoId);
  const isPaneActiveRef = useRef(effectivePaneActive);
  const isAppActiveRef = useRef(isAppActive);
  const handleViewableItemsChangedRef = useRef(handleViewableItemsChanged);

  useEffect(() => {
    activeVideoIdRef.current = activeVideoId;
    isPaneActiveRef.current = effectivePaneActive;
    isAppActiveRef.current = isAppActive;
    handleViewableItemsChangedRef.current = handleViewableItemsChanged;
    setMountedVideoIds((prev) => {
      const next = reconcileMountedVideoIds({
        currentMountedIds: prev,
        activeVideoId,
        visibleIds: visibleVideoIdsRef.current,
        isPaneActive: effectivePaneActive,
        isAppActive,
      });
      return areStringSetsEqual(prev, next) ? prev : next;
    });
  }, [
    activeVideoId,
    effectivePaneActive,
    isAppActive,
    handleViewableItemsChanged,
  ]);

  const [viewabilityConfigCallbackPairs] = useState(() => [
    {
      viewabilityConfig: FEED_VIEWABILITY_CONFIG,
      onViewableItemsChanged: (info: {
        viewableItems: {
          isViewable: boolean;
          item: StatusItem;
          index?: number | null;
        }[];
      }) => {
        handleViewableItemsChangedRef.current(info);
      },
    },
    {
      viewabilityConfig: MOUNTED_VIDEO_VIEWABILITY_CONFIG,
      onViewableItemsChanged: ({
        viewableItems,
      }: {
        viewableItems: {
          isViewable: boolean;
          item: StatusItem;
        }[];
      }) => {
        const nextVisible = new Set<string>();
        for (const entry of viewableItems) {
          if (
            entry.isViewable &&
            entry.item?.type === "video" &&
            entry.item.id
          ) {
            nextVisible.add(entry.item.id);
          }
        }
        visibleVideoIdsRef.current = nextVisible;
        setMountedVideoIds((prev) => {
          const next = reconcileMountedVideoIds({
            currentMountedIds: prev,
            activeVideoId: activeVideoIdRef.current,
            visibleIds: nextVisible,
            isPaneActive: isPaneActiveRef.current,
            isAppActive: isAppActiveRef.current,
          });
          return areStringSetsEqual(prev, next) ? prev : next;
        });
      },
    },
  ]);

  const handleAuthorPress = useCallback(
    (author: StatusAuthor | undefined) => {
      if (!author?.id) return;
      if (onOpenAuthorProfile) {
        onOpenAuthorProfile(author);
        return;
      }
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
    [onOpenAuthorProfile, router],
  );

  const handleOpenComments = useCallback(
    (item: StatusItem) => {
      setPendingCommentPost(item);
      router.push({
        pathname: "/post-comments",
        params: {
          postId: item.id,
          postAuthorId: item.userId,
          initialCommentCount: String(item.commentCount ?? 0),
        },
      } as never);
    },
    [router],
  );

  useEffect(() => {
    return subscribeCommentCountChange((id, count) => {
      handleCommentCountChange(id, count);
    });
  }, [handleCommentCountChange]);

  const closeMenu = useCallback(() => {
    setMenuTarget(null);
  }, []);

  const openMenu = useCallback((item: StatusItem) => {
    setMenuTarget(item);
  }, []);

  const handleUnmutual = useCallback(
    (authorId: string, authorName: string | null | undefined) => {
      requestUnmutual(authorId, authorName);
    },
    [requestUnmutual],
  );

  const renderPostItem = useCallback(
    ({ item }: { item: StatusItem }) => {
      const isVideo = item.type === "video" && Boolean(item.videoUrl);
      const isAudio = item.type === "audio" && Boolean(item.audioUrl);
      const videoKey = isVideo ? statusVideoKey(item.id) : null;
      const audioKey = isAudio ? statusAudioKey(item.id) : null;
      const thumbKey =
        isVideo && !item.imageUrl ? statusVideoThumbKey(item.id) : null;
      const imageKey =
        item.type === "image" && item.imageUrl ? statusImageKey(item.id) : null;
      const localVideoUri = videoKey ? localMedia[videoKey] : undefined;
      const localAudioUri = audioKey ? localMedia[audioKey] : undefined;
      const localImageUri = imageKey
        ? (localMedia[imageKey] ?? getCachedMediaUriSync(imageKey) ?? undefined)
        : thumbKey
          ? (localMedia[thumbKey] ?? getCachedMediaUriSync(thumbKey) ?? undefined)
          : undefined;
      const mediaUnavailableOffline =
        effectiveOffline &&
        ((videoKey !== null &&
          Boolean(mediaChecked[videoKey]) &&
          !localVideoUri) ||
          (audioKey !== null &&
            Boolean(mediaChecked[audioKey]) &&
            !localAudioUri) ||
          (imageKey !== null &&
            Boolean(mediaChecked[imageKey]) &&
            !localImageUri));
      const shouldMountVideo =
        isVideo &&
        effectivePaneActive &&
        isAppActive &&
        (activeVideoId === item.id || mountedVideoIds.has(item.id));

      return (
        <StatusCard
          item={item}
          theme={theme}
          isMine={item.userId === currentUserId}
          localVideoUri={localVideoUri}
          localImageUri={localImageUri}
          localAudioUri={localAudioUri}
          remoteVideoUrl={
            resolveStatusMediaUrl(item.videoUrl) ?? item.videoUrl ?? undefined
          }
          remoteImageUrl={
            resolveStatusMediaUrl(item.imageUrl) ?? item.imageUrl ?? undefined
          }
          remoteAudioUrl={
            resolveStatusMediaUrl(item.audioUrl) ?? item.audioUrl ?? undefined
          }
          mediaUnavailableOffline={mediaUnavailableOffline}
          isActiveVideo={
            effectivePaneActive && isAppActive && activeVideoId === item.id
          }
          isActiveAudio={
            effectivePaneActive && isAppActive && activeAudioId === item.id
          }
          shouldMountVideo={shouldMountVideo}
          isFeedActive={effectivePaneActive && isAppActive}
          cachedVideoAspectRatio={
            isVideo ? videoAspectRatios[item.id] : undefined
          }
          videoMuted={videoMuted}
          onAuthorPress={handleAuthorPress}
          onHidePost={handleHideFeedPost}
          onOpenMenu={openMenu}
          onToggleLike={handleToggleLike}
          onShare={setShareTarget}
          onPressRepost={setRepostTarget}
          onToggleSave={handleToggleSave}
          onOpenComments={handleOpenComments}
          onToggleMute={toggleVideoMute}
          onAudioPlaybackStart={handleAudioPlaybackStart}
          onOpenMedia={onOpenMedia}
          onVideoAspectRatio={handleVideoAspectRatio}
          onPollUpdated={handlePollUpdated}
        />
      );
    },
    [
      theme,
      currentUserId,
      effectiveOffline,
      localMedia,
      mediaChecked,
      effectivePaneActive,
      isAppActive,
      activeVideoId,
      mountedVideoIds,
      activeAudioId,
      videoAspectRatios,
      videoMuted,
      handleAuthorPress,
      handleHideFeedPost,
      handlePollUpdated,
      openMenu,
      handleToggleLike,
      handleToggleSave,
      handleOpenComments,
      toggleVideoMute,
      handleAudioPlaybackStart,
      handleVideoAspectRatio,
      onOpenMedia,
    ],
  );

  const restoredScrollAuthorRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !singleAuthorId ||
      initialScrollOffset <= 0 ||
      loading ||
      items.length === 0
    ) {
      return;
    }
    if (restoredScrollAuthorRef.current === singleAuthorId) return;
    restoredScrollAuthorRef.current = singleAuthorId;
    let raf2 = 0;
    const raf = requestAnimationFrame(() => {
      feedListRef.current?.scrollToOffset({
        offset: initialScrollOffset,
        animated: false,
      });
      raf2 = requestAnimationFrame(() => {
        setRestoredScrollForAuthor(singleAuthorId);
      });
    });
    return () => {
      cancelAnimationFrame(raf);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [singleAuthorId, initialScrollOffset, loading, items.length, feedListRef]);

  const handleFeedScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!singleAuthorId) return;
      setProfilePostsScrollOffset(
        singleAuthorId,
        event.nativeEvent.contentOffset.y,
      );
    },
    [singleAuthorId],
  );

  const handleEndReached = useCallback(() => {
    void handleLoadMore();
  }, [handleLoadMore]);

  const feedRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={() => {
          void fetchStatuses(true);
        }}
        tintColor={theme.primary}
      />
    ),
    [refreshing, fetchStatuses, theme.primary],
  );

  const handleListScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (singleAuthorId) handleFeedScroll(e);
      onScroll?.(e);
    },
    [handleFeedScroll, onScroll, singleAuthorId],
  );

  const feedEmpty = useMemo(
    () => (
      <EmptyState
        title={
          savedMode
            ? "No saved posts yet"
            : repostsMode
              ? "No reposts yet"
              : isAuthorFilterMode
                ? "No posts found"
                : "No posts yet"
        }
        subtitle={
          savedMode
            ? "Tap the bookmark icon on any post to save it here."
            : repostsMode
              ? repostsUserId && repostsUserId !== currentUserId
                ? "Reposts from this user will appear here."
                : "Tap the repost icon on any post to share it here."
              : isAuthorFilterMode
                ? authorFilterKey.includes(",")
                  ? "None of these users have posted yet."
                  : "This user hasn't posted anything yet."
                : "Posts from QMeet users will appear here. Tap Post below to create your first post."
        }
      />
    ),
    [savedMode, repostsMode, repostsUserId, currentUserId, isAuthorFilterMode, authorFilterKey],
  );

  const feedFooter = useMemo(
    () =>
      loadingMore ? (
        hideFeedHeader ? (
          <View style={styles.loadingFooter}>
            <View
              style={[
                styles.footerSkeletonBar,
                { backgroundColor: theme.backgroundElement },
              ]}
            />
          </View>
        ) : (
          <View style={styles.loadingFooter}>
            <ActivityIndicator color={theme.primary} />
          </View>
        )
      ) : undefined,
    [hideFeedHeader, loadingMore, theme.backgroundElement, theme.primary],
  );

  const listHeader = useMemo(
    () => (
      <>
        {hideFeedHeader ? undefined : <StatusHeader />}
        {hideFeedHeader ? null : (
          <StatusComposerPrompt
            profile={ownProfile}
            onPress={onOpenComposer}
          />
        )}
        {listHeaderComponent}
      </>
    ),
    [hideFeedHeader, ownProfile, onOpenComposer, listHeaderComponent],
  );

  const compactLoadingSkeleton = useMemo(
    () => (
      <View accessibilityElementsHidden>
        {[0, 1, 2].map((idx) => (
          <View
            key={idx}
            style={[
              styles.compactSkeletonRow,
              { borderBottomColor: theme.border },
            ]}
          >
            <View
              style={[
                styles.compactSkeletonAvatar,
                { backgroundColor: theme.backgroundElement },
              ]}
            />
            <View style={styles.compactSkeletonBody}>
              <View style={styles.compactSkeletonMeta}>
                <View
                  style={[
                    styles.compactSkeletonAuthor,
                    { backgroundColor: theme.backgroundElement },
                  ]}
                />
                <View
                  style={[
                    styles.compactSkeletonTime,
                    { backgroundColor: theme.backgroundElement },
                  ]}
                />
              </View>
              <View
                style={[
                  styles.compactSkeletonLineLong,
                  { backgroundColor: theme.backgroundElement },
                ]}
              />
              <View
                style={[
                  styles.compactSkeletonLineMed,
                  { backgroundColor: theme.backgroundElement },
                ]}
              />
              <View style={styles.compactSkeletonActions}>
                <View
                  style={[
                    styles.compactSkeletonAction,
                    { backgroundColor: theme.backgroundElement },
                  ]}
                />
                <View
                  style={[
                    styles.compactSkeletonAction,
                    { backgroundColor: theme.backgroundElement },
                  ]}
                />
                <View
                  style={[
                    styles.compactSkeletonAction,
                    { backgroundColor: theme.backgroundElement },
                  ]}
                />
                <View
                  style={[
                    styles.compactSkeletonAction,
                    { backgroundColor: theme.backgroundElement },
                  ]}
                />
              </View>
            </View>
          </View>
        ))}
      </View>
    ),
    [theme.backgroundElement, theme.border],
  );

  const listEmptyNode = useMemo(() => {
    if (loading && items.length === 0) {
      return hideFeedHeader ? compactLoadingSkeleton : <FeedSkeleton />;
    }
    if (error && items.length === 0) {
      return (
        <EmptyState
          title={error}
          isError
          onRetry={() => void fetchStatuses()}
        />
      );
    }
    return feedEmpty;
  }, [
    compactLoadingSkeleton,
    error,
    feedEmpty,
    fetchStatuses,
    hideFeedHeader,
    items.length,
    loading,
  ]);

  return (
    <View style={styles.container}>
      <OfflineBanner visible={effectiveOffline} />
      {!listHeaderComponent && loading && items.length === 0 ? (
        <>
          {!hideFeedHeader ? <StatusHeader /> : null}
          {hideFeedHeader ? compactLoadingSkeleton : <FeedSkeleton />}
        </>
      ) : !listHeaderComponent && error && items.length === 0 ? (
        <>
          {!hideFeedHeader ? <StatusHeader /> : null}
          <EmptyState
            title={error}
            isError
            onRetry={() => void fetchStatuses()}
          />
        </>
      ) : (
        <FlatList
          ref={feedListRef}
          data={items}
          keyExtractor={statusKeyExtractor}
          contentContainerStyle={
            listHeaderComponent
              ? styles.feedContentNoTopPadding
              : styles.feedContent
          }
          initialNumToRender={5}
          windowSize={5}
          maxToRenderPerBatch={4}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews={Platform.OS === "android"}
          viewabilityConfigCallbackPairs={viewabilityConfigCallbackPairs}
          onEndReached={handleEndReached}
          onEndReachedThreshold={1.5}
          onScroll={handleListScroll}
          scrollEventThrottle={16}
          showsVerticalScrollIndicator={false}
          refreshControl={feedRefreshControl}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmptyNode}
          ListFooterComponent={feedFooter}
          renderItem={renderPostItem}
        />
      )}

      {menuTarget ? (
        <StatusActionSheet
          target={menuTarget}
          currentUserId={currentUserId}
          friendshipStatus={friendshipByUser[menuTarget.userId]?.status}
          friendshipActing={friendshipActingIds.has(menuTarget.userId)}
          onClose={closeMenu}
          onEditPost={setEditTarget}
          onHidePost={handleHideFeedPost}
          onFeedFeedback={handleFeedFeedback}
          onPostDeleted={removeStatusLocal}
          onUserBlocked={removeAuthorStatusesLocal}
          onUnmutual={handleUnmutual}
          onMutualAction={handlePostFriendshipPress}
        />
      ) : null}

      {shareTarget ? (
        <ShareStatusModal
          visible
          status={shareTarget}
          chats={chats}
          onClose={() => setShareTarget(null)}
        />
      ) : null}

      {repostTarget ? (
        <RepostModal
          item={repostTarget}
          currentUserId={currentUserId}
          onClose={() => setRepostTarget(null)}
          onRepost={handleRepost}
          onQuoteRepost={handleQuoteRepost}
          onUndoRepost={handleUndoRepost}
        />
      ) : null}

      {editTarget ? (
        <EditPostModal
          visible
          post={editTarget}
          currentUserId={currentUserId}
          onClose={() => setEditTarget(null)}
        />
      ) : null}
    </View>
  );
}

// Memoized: the home shell keeps this pane mounted (hidden) after first
// visit, so unrelated shell updates must not re-render the whole feed.
export const StatusPanel = memo(StatusPanelInner);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  feedContent: {
    paddingTop: 8,
    paddingBottom: 136,
  },
  feedContentNoTopPadding: {
    paddingTop: 0,
    paddingBottom: 72,
  },
  loadingFooter: {
    alignItems: "center",
    padding: 16,
  },
  footerSkeletonBar: {
    borderRadius: 6,
    height: 12,
    width: "45%",
  },
  compactSkeletonRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  compactSkeletonAvatar: {
    borderRadius: 19,
    height: 38,
    width: 38,
  },
  compactSkeletonBody: {
    flex: 1,
    gap: 6,
  },
  compactSkeletonMeta: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    minHeight: 20,
  },
  compactSkeletonAuthor: {
    borderRadius: 6,
    height: 13,
    width: 110,
  },
  compactSkeletonTime: {
    borderRadius: 5,
    height: 11,
    width: 28,
  },
  compactSkeletonLineLong: {
    borderRadius: 6,
    height: 13,
    width: "90%",
  },
  compactSkeletonLineMed: {
    borderRadius: 6,
    height: 13,
    width: "62%",
  },
  compactSkeletonActions: {
    flexDirection: "row",
    gap: 20,
    marginTop: 4,
  },
  compactSkeletonAction: {
    borderRadius: 7,
    height: 14,
    width: 28,
  },
});
