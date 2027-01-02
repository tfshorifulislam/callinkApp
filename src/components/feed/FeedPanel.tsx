import { useRouter } from "expo-router";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactElement,
} from "react";
import {
  ActivityIndicator,
  FlatList,
  PanResponder,
  RefreshControl,
  StyleSheet,
  View,
  type PanResponderGestureState,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { EditPostModal } from "@/components/home/EditPostModal";
import { RepostModal } from "@/components/home/RepostModal";
import { ShareStatusModal } from "@/components/home/ShareStatusModal";
import { StatusActionSheet } from "@/components/home/StatusActionSheet";
import { StatusCard } from "@/components/home/StatusCard";
import {
  statusAudioKey,
  statusImageKey,
  statusVideoKey,
  statusVideoThumbKey,
} from "@/components/home/StatusMedia";
import {
  FeedComposer,
  FeedHeader,
  FeedTabBar,
} from "@/components/feed/FeedHeader";
import { SuggestedPeopleToFollow } from "@/components/feed/SuggestedPeopleToFollow";
import { useFeedActiveVideo } from "@/components/feed/use-feed-active-video";
import { EmptyState } from "@/components/shared/EmptyState";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import { FeedSkeleton } from "@/components/shared/SkeletonLayouts";
import { shouldDeferVideoMountForScrollRestore } from "@/components/shared/video/video-transition-state";
import { useStatusFeed } from "@/hooks/use-status-feed";
import { useTheme } from "@/hooks/use-theme";
import { setPendingCommentPost, subscribeCommentCountChange } from "@/services/api/post-comment-handoff";
import type { FeedTabFilter } from "@/services/api/feed.api";
import { resolveStatusMediaUrl } from "@/services/api/statuses.api";
import { setProfilePostsScrollOffset } from "@/services/cache/profile-posts-cache";
import type { Chat, PollData, StatusAuthor, StatusItem } from "@/types/chat";

const VIEWABILITY_CONFIG = {
  itemVisiblePercentThreshold: 60,
  minimumViewTime: 80,
};
const SUGGESTED_FOLLOWS_AFTER_POST_COUNT = 10;
const keyExtractor = (item: StatusItem) => item.id;

const SWIPE_ACTIVATION_PX = 12;
const SWIPE_MIN_DISTANCE_PX = 48;
const SWIPE_MIN_FLICK_DISTANCE_PX = 24;
const SWIPE_MIN_VELOCITY = 0.3;
const SWIPE_HORIZONTAL_DOMINANCE = 1.5;

type FeedSwipeIntent = "horizontal" | "vertical" | "diagonal";

function classifyFeedSwipe(
  gesture: Pick<PanResponderGestureState, "dx" | "dy">,
): FeedSwipeIntent | null {
  const absDx = Math.abs(gesture.dx);
  const absDy = Math.abs(gesture.dy);
  if (Math.max(absDx, absDy) < SWIPE_ACTIVATION_PX) return null;
  if (absDx > absDy * SWIPE_HORIZONTAL_DOMINANCE) return "horizontal";
  if (absDy > absDx * SWIPE_HORIZONTAL_DOMINANCE) return "vertical";
  return "diagonal";
}

type FeedStateSnapshot = {
  activeVideoId: string | null;
  activeAudioId: string | null;
  localMedia: Record<string, string>;
  mediaChecked: Record<string, boolean>;
  videoAspectRatios: Record<string, number>;
  videoMuted: boolean;
  effectiveOffline: boolean;
  effectivePaneActive: boolean;
  isAppActive: boolean;
};

type PostMediaSlice = {
  isActiveVideo: boolean;
  isActiveAudio: boolean;
  shouldMountVideo: boolean;
  localVideoUri: string | undefined;
  localImageUri: string | undefined;
  localAudioUri: string | undefined;
  mediaUnavailableOffline: boolean;
  cachedVideoAspectRatio: number | undefined;
  videoMuted: boolean;
};

function computePostMediaSlice(
  item: StatusItem,
  state: FeedStateSnapshot,
): PostMediaSlice {
  const isVideo = item.type === "video" && Boolean(item.videoUrl);
  const isAudio = item.type === "audio" && Boolean(item.audioUrl);
  const videoKey = isVideo ? statusVideoKey(item.id) : null;
  const audioKey = isAudio ? statusAudioKey(item.id) : null;
  const thumbKey =
    isVideo && !item.imageUrl ? statusVideoThumbKey(item.id) : null;
  const imageKey =
    item.type === "image" && item.imageUrl ? statusImageKey(item.id) : null;
  const localVideoUri = videoKey ? state.localMedia[videoKey] : undefined;
  const localAudioUri = audioKey ? state.localMedia[audioKey] : undefined;
  const localImageUri = imageKey
    ? state.localMedia[imageKey]
    : thumbKey
      ? state.localMedia[thumbKey]
      : undefined;
  const mediaUnavailableOffline =
    state.effectiveOffline &&
    ((videoKey !== null &&
      Boolean(state.mediaChecked[videoKey]) &&
      !localVideoUri) ||
      (audioKey !== null &&
        Boolean(state.mediaChecked[audioKey]) &&
        !localAudioUri) ||
      (imageKey !== null &&
        Boolean(state.mediaChecked[imageKey]) &&
        !localImageUri));
  const feedActive = state.effectivePaneActive && state.isAppActive;
  const isActiveVideo = feedActive && state.activeVideoId === item.id;
  return {
    isActiveVideo,
    isActiveAudio: feedActive && state.activeAudioId === item.id,
    shouldMountVideo: isVideo && isActiveVideo,
    localVideoUri,
    localImageUri,
    localAudioUri,
    mediaUnavailableOffline,
    cachedVideoAspectRatio: isVideo
      ? state.videoAspectRatios[item.id]
      : undefined,
    videoMuted: isVideo ? state.videoMuted : false,
  };
}

function areSlicesEqual(a: PostMediaSlice, b: PostMediaSlice): boolean {
  return (
    a.isActiveVideo === b.isActiveVideo &&
    a.isActiveAudio === b.isActiveAudio &&
    a.shouldMountVideo === b.shouldMountVideo &&
    a.localVideoUri === b.localVideoUri &&
    a.localImageUri === b.localImageUri &&
    a.localAudioUri === b.localAudioUri &&
    a.mediaUnavailableOffline === b.mediaUnavailableOffline &&
    a.cachedVideoAspectRatio === b.cachedVideoAspectRatio &&
    a.videoMuted === b.videoMuted
  );
}

type FeedStateStore = {
  getSlice: (item: StatusItem) => PostMediaSlice;
  subscribe: (listener: () => void) => () => void;
};

type PostRowProps = {
  item: StatusItem;
  theme: ReturnType<typeof useTheme>;
  currentUserId: string;
  store: FeedStateStore;
  onAuthorPress: (author: StatusAuthor | undefined) => void;
  onHidePost: (item: StatusItem) => void;
  onOpenMenu: (item: StatusItem) => void;
  onToggleLike: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onPressRepost: (item: StatusItem) => void;
  onToggleSave: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onToggleMute: () => void;
  onAudioPlaybackStart: (item: StatusItem) => void;
  onOpenMedia?: (item: StatusItem) => void;
  onVideoAspectRatio: (postId: string, ratio: number) => void;
  onRegisterVideoSurface?: (
    postId: string,
    ref: ComponentRef<typeof View> | null,
  ) => void;
  onPollUpdated: (statusId: string, updatedPoll: PollData) => void;
};

const FeedPostRow = memo(function FeedPostRow({
  item,
  theme,
  currentUserId,
  store,
  onAuthorPress,
  onHidePost,
  onOpenMenu,
  onToggleLike,
  onShare,
  onPressRepost,
  onToggleSave,
  onOpenComments,
  onToggleMute,
  onAudioPlaybackStart,
  onOpenMedia,
  onVideoAspectRatio,
  onRegisterVideoSurface,
  onPollUpdated,
}: PostRowProps) {
  const [slice, setSlice] = useState(() => store.getSlice(item));
  const [prevItem, setPrevItem] = useState(item);
  if (prevItem !== item) {
    setPrevItem(item);
    const next = store.getSlice(item);
    if (!areSlicesEqual(slice, next)) setSlice(next);
  }
  useEffect(
    () =>
      store.subscribe(() => {
        setSlice((prev) => {
          const next = store.getSlice(item);
          return areSlicesEqual(prev, next) ? prev : next;
        });
      }),
    [item, store],
  );

  const remoteVideoUrl = useMemo(
    () =>
      item.videoUrl
        ? (resolveStatusMediaUrl(item.videoUrl) ?? item.videoUrl)
        : undefined,
    [item.videoUrl],
  );
  const remoteImageUrl = useMemo(
    () =>
      item.imageUrl
        ? (resolveStatusMediaUrl(item.imageUrl) ?? item.imageUrl)
        : undefined,
    [item.imageUrl],
  );
  const remoteAudioUrl = useMemo(
    () =>
      item.audioUrl
        ? (resolveStatusMediaUrl(item.audioUrl) ?? item.audioUrl)
        : undefined,
    [item.audioUrl],
  );

  return (
    <StatusCard
      item={item}
      theme={theme}
      isMine={item.userId === currentUserId}
      localVideoUri={slice.localVideoUri}
      localImageUri={slice.localImageUri}
      localAudioUri={slice.localAudioUri}
      remoteVideoUrl={remoteVideoUrl}
      remoteImageUrl={remoteImageUrl}
      remoteAudioUrl={remoteAudioUrl}
      mediaUnavailableOffline={slice.mediaUnavailableOffline}
      isActiveVideo={slice.isActiveVideo}
      isActiveAudio={slice.isActiveAudio}
      shouldMountVideo={slice.shouldMountVideo}
      cachedVideoAspectRatio={slice.cachedVideoAspectRatio}
      videoMuted={slice.videoMuted}
      onAuthorPress={onAuthorPress}
      onHidePost={onHidePost}
      onOpenMenu={onOpenMenu}
      onToggleLike={onToggleLike}
      onShare={onShare}
      onPressRepost={onPressRepost}
      onToggleSave={onToggleSave}
      onOpenComments={onOpenComments}
      onToggleMute={onToggleMute}
      onAudioPlaybackStart={onAudioPlaybackStart}
      onOpenMedia={onOpenMedia}
      onVideoAspectRatio={onVideoAspectRatio}
      onRegisterVideoSurface={onRegisterVideoSurface}
      onPollUpdated={onPollUpdated}
    />
  );
});

export type FeedPanelProps = {
  currentUserId: string;
  chats: Chat[];
  refreshKey?: number;
  reselectKey?: number;
  isOffline?: boolean;
  authorFilterUserIds?: string[];
  savedMode?: boolean;
  repostsMode?: boolean;
  repostsUserId?: string;
  hideFeedHeader?: boolean;
  listHeaderComponent?: ReactElement;
  onOpenAuthorProfile?: (author: StatusAuthor) => void;
  focusStatus?: { id: string; nonce: string; commentId?: string } | null;
  isPaneActive?: boolean;
  onOpenMedia?: (item: StatusItem) => void;
  onOpenComposer?: () => void;
  onAuthorTotalCount?: (total: number) => void;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

function FeedPanelInner({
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
}: FeedPanelProps) {
  const theme = useTheme();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<FeedTabFilter>("discover");
  const scrollOffsetsByTabRef = useRef<Record<FeedTabFilter, number>>({
    discover: 0,
    following: 0,
  });
  const [isFeedGestureActive, setIsFeedGestureActive] = useState(false);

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

  const handleOpenPostComposer = useCallback(() => {
    if (onOpenComposer) {
      onOpenComposer();
      return;
    }
    router.push("/create-post" as never);
  }, [onOpenComposer, router]);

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
    handleAudioPlaybackStart,
    handleVideoAspectRatio,
  } = useStatusFeed({
    currentUserId,
    authorFilterUserIds,
    savedMode,
    repostsMode,
    repostsUserId,
    feedFilter: activeTab,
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
  const isFeedMode = !isAuthorFilterMode && !savedMode && !repostsMode;
  const effectivePaneActive = isPaneActive && !isRestoringInitialScroll;

  const {
    activeVideoId: managedVideoId,
    registerVideoSurface,
    updateActiveVideo,
  } = useFeedActiveVideo(isFeedMode && effectivePaneActive && isAppActive);
  const effectiveActiveVideoId = isFeedMode ? managedVideoId : activeVideoId;

  const snapshotRef = useRef<FeedStateSnapshot>({
    activeVideoId: effectiveActiveVideoId,
    activeAudioId,
    localMedia,
    mediaChecked,
    videoAspectRatios,
    videoMuted,
    effectiveOffline,
    effectivePaneActive,
    isAppActive,
  });
  const listenersRef = useRef<Set<() => void>>(new Set());
  const [stateStore] = useState<FeedStateStore>(() => ({
    getSlice: (item) => computePostMediaSlice(item, snapshotRef.current),
    subscribe: (listener) => {
      listenersRef.current.add(listener);
      return () => listenersRef.current.delete(listener);
    },
  }));

  useEffect(() => {
    snapshotRef.current = {
      activeVideoId: effectiveActiveVideoId,
      activeAudioId,
      localMedia,
      mediaChecked,
      videoAspectRatios,
      videoMuted,
      effectiveOffline,
      effectivePaneActive,
      isAppActive,
    };
    listenersRef.current.forEach((listener) => listener());
  }, [
    effectiveActiveVideoId,
    activeAudioId,
    localMedia,
    mediaChecked,
    videoAspectRatios,
    videoMuted,
    effectiveOffline,
    effectivePaneActive,
    isAppActive,
  ]);

  const handleViewableItemsChangedRef = useRef(handleViewableItemsChanged);
  useEffect(() => {
    handleViewableItemsChangedRef.current = handleViewableItemsChanged;
  }, [handleViewableItemsChanged]);

  const [viewabilityConfigCallbackPairs] = useState(() => [
    {
      viewabilityConfig: VIEWABILITY_CONFIG,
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
  ]);

  const handleRegisterVideoSurface = useCallback(
    (postId: string, ref: ComponentRef<typeof View> | null) => {
      if (isFeedMode) registerVideoSurface(postId, ref);
    },
    [isFeedMode, registerVideoSurface],
  );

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

  useEffect(
    () =>
      subscribeCommentCountChange((id, count) => {
        handleCommentCountChange(id, count);
      }),
    [handleCommentCountChange],
  );

  const closeMenu = useCallback(() => setMenuTarget(null), []);
  const openMenu = useCallback((item: StatusItem) => setMenuTarget(item), []);
  const handleUnmutual = useCallback(
    (authorId: string, authorName: string | null | undefined) => {
      requestUnmutual(authorId, authorName);
    },
    [requestUnmutual],
  );

  const suggestedFeedSessionKey = String(refreshKey ?? 0);

  const renderPostItem = useCallback(
    ({ item, index }: { item: StatusItem; index: number }) => {
      const postRow = (
        <FeedPostRow
          item={item}
          theme={theme}
          currentUserId={currentUserId}
          store={stateStore}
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
          onRegisterVideoSurface={
            isFeedMode ? handleRegisterVideoSurface : undefined
          }
          onPollUpdated={handlePollUpdated}
        />
      );

      if (
        !isFeedMode ||
        hideFeedHeader ||
        (index + 1) % SUGGESTED_FOLLOWS_AFTER_POST_COUNT !== 0
      ) {
        return postRow;
      }

      return (
        <>
          {postRow}
          <SuggestedPeopleToFollow
            currentUserId={currentUserId}
            feedSessionKey={suggestedFeedSessionKey}
          />
        </>
      );
    },
    [
      theme,
      currentUserId,
      stateStore,
      handleAuthorPress,
      handleHideFeedPost,
      openMenu,
      handleToggleLike,
      handleToggleSave,
      handleOpenComments,
      toggleVideoMute,
      handleAudioPlaybackStart,
      onOpenMedia,
      handleVideoAspectRatio,
      isFeedMode,
      hideFeedHeader,
      handleRegisterVideoSurface,
      handlePollUpdated,
      suggestedFeedSessionKey,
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

  const handleFeedRefresh = useCallback(() => {
    void fetchStatuses(true);
  }, [fetchStatuses]);

  const handleSelectTab = useCallback(
    (nextTab: FeedTabFilter) => {
      if (nextTab === activeTab) return;
      setActiveTab(nextTab);
    },
    [activeTab],
  );

  const previousTabRef = useRef<FeedTabFilter>(activeTab);
  useEffect(() => {
    if (previousTabRef.current === activeTab) return;
    previousTabRef.current = activeTab;
    const offset = scrollOffsetsByTabRef.current[activeTab] ?? 0;
    const raf = requestAnimationFrame(() => {
      feedListRef.current?.scrollToOffset({ offset, animated: false });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeTab, feedListRef]);

  const canSwipeTabs = isFeedMode && !hideFeedHeader && isPaneActive;

  const feedPanResponder = useMemo(() => {
    const shouldClaimGesture = (
      gesture: PanResponderGestureState,
    ): boolean => {
      if (!canSwipeTabs) return false;
      if ((gesture.numberActiveTouches ?? 1) > 1) return false;
      const intent = classifyFeedSwipe(gesture);
      return intent === "horizontal" || intent === "diagonal";
    };

    const finishGesture = () => {
      setIsFeedGestureActive(false);
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponder: (_, gesture) =>
        shouldClaimGesture(gesture),
      onMoveShouldSetPanResponderCapture: (_, gesture) =>
        shouldClaimGesture(gesture),
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: () => {
        setIsFeedGestureActive(true);
      },
      onPanResponderRelease: (_, gesture) => {
        setIsFeedGestureActive(false);
        if (!canSwipeTabs) return;
        if (classifyFeedSwipe(gesture) !== "horizontal") return;

        const absDx = Math.abs(gesture.dx);
        const absVx = Math.abs(gesture.vx);
        const isLongEnough = absDx >= SWIPE_MIN_DISTANCE_PX;
        const isQuickFlick =
          absDx >= SWIPE_MIN_FLICK_DISTANCE_PX &&
          absVx >= SWIPE_MIN_VELOCITY;
        if (!isLongEnough && !isQuickFlick) return;

        if (gesture.dx < 0 && activeTab === "discover") {
          handleSelectTab("following");
        } else if (gesture.dx > 0 && activeTab === "following") {
          handleSelectTab("discover");
        }
      },
      onPanResponderTerminate: finishGesture,
    });
  }, [activeTab, canSwipeTabs, handleSelectTab]);

  const handleListScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (isFeedMode) {
        scrollOffsetsByTabRef.current[activeTab] =
          event.nativeEvent.contentOffset.y;
      }
      if (singleAuthorId) {
        setProfilePostsScrollOffset(
          singleAuthorId,
          event.nativeEvent.contentOffset.y,
        );
      }
      if (isFeedMode) void updateActiveVideo();
      onScroll?.(event);
    },
    [activeTab, isFeedMode, onScroll, singleAuthorId, updateActiveVideo],
  );

  const handleScrollSettled = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (isFeedMode) void updateActiveVideo();
      onScroll?.(event);
    },
    [isFeedMode, onScroll, updateActiveVideo],
  );

  const handleEndReached = useCallback(() => {
    void handleLoadMore();
  }, [handleLoadMore]);

  const feedRefreshControl = useMemo(
    () => (
      <RefreshControl
        enabled={!isFeedGestureActive}
        refreshing={refreshing}
        onRefresh={handleFeedRefresh}
        tintColor={theme.primary}
      />
    ),
    [handleFeedRefresh, isFeedGestureActive, refreshing, theme.primary],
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
                : activeTab === "following"
                  ? "No posts from people you follow"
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
                : activeTab === "following"
                  ? "Follow people on beeSky to see their posts here."
                  : "Posts from beeSky users will appear here. Tap Post to create your first post."
        }
      />
    ),
    [
      activeTab,
      savedMode,
      repostsMode,
      repostsUserId,
      currentUserId,
      isAuthorFilterMode,
      authorFilterKey,
    ],
  );

  const listHeader = useMemo(
    () => (
      <>
        {hideFeedHeader ? null : <FeedHeader />}
        {hideFeedHeader ? null : (
          <FeedTabBar activeTab={activeTab} onSelectTab={handleSelectTab} />
        )}
        {isFeedMode && !hideFeedHeader ? (
          <FeedComposer onPress={handleOpenPostComposer} />
        ) : null}
        {listHeaderComponent}
      </>
    ),
    [
      hideFeedHeader,
      isFeedMode,
      activeTab,
      handleSelectTab,
      handleOpenPostComposer,
      listHeaderComponent,
    ],
  );

  const compactSkeleton = useMemo(
    () => (
      <View accessibilityElementsHidden>
        {[0, 1, 2].map((idx) => (
          <View
            key={idx}
            style={[
              styles.skeletonRow,
              { borderBottomColor: theme.border },
            ]}
          >
            <View
              style={[
                styles.skeletonAvatar,
                { backgroundColor: theme.backgroundElement },
              ]}
            />
            <View style={styles.skeletonBody}>
              <View
                style={[
                  styles.skeletonAuthor,
                  { backgroundColor: theme.backgroundElement },
                ]}
              />
              <View
                style={[
                  styles.skeletonLineLong,
                  { backgroundColor: theme.backgroundElement },
                ]}
              />
              <View
                style={[
                  styles.skeletonLineMed,
                  { backgroundColor: theme.backgroundElement },
                ]}
              />
            </View>
          </View>
        ))}
      </View>
    ),
    [theme.backgroundElement, theme.border],
  );

  const listEmpty = useMemo(() => {
    if (loading && items.length === 0) {
      return hideFeedHeader ? compactSkeleton : <FeedSkeleton />;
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
    compactSkeleton,
    error,
    feedEmpty,
    fetchStatuses,
    hideFeedHeader,
    items.length,
    loading,
  ]);

  const listFooter = useMemo(
    () =>
      loadingMore ? (
        <View style={styles.loadingFooter}>
          {hideFeedHeader ? (
            <View
              style={[
                styles.footerBar,
                { backgroundColor: theme.backgroundElement },
              ]}
            />
          ) : (
            <ActivityIndicator color={theme.primary} />
          )}
        </View>
      ) : undefined,
    [hideFeedHeader, loadingMore, theme.backgroundElement, theme.primary],
  );

  return (
    <View style={styles.container} {...feedPanResponder.panHandlers}>
      <OfflineBanner visible={effectiveOffline} />
      <FlatList
        ref={feedListRef}
        data={items}
        keyExtractor={keyExtractor}
        scrollEnabled={!isFeedGestureActive}
        bounces={!isFeedGestureActive}
        contentContainerStyle={[
          styles.feedContent,
          hideFeedHeader && styles.feedContentCompact,
        ]}
        initialNumToRender={4}
        windowSize={9}
        maxToRenderPerBatch={4}
        updateCellsBatchingPeriod={40}
        onEndReached={handleEndReached}
        onEndReachedThreshold={2}
        onScroll={handleListScroll}
        onScrollEndDrag={handleScrollSettled}
        onMomentumScrollEnd={handleScrollSettled}
        scrollEventThrottle={onScroll || singleAuthorId ? 16 : 100}
        showsVerticalScrollIndicator={false}
        viewabilityConfigCallbackPairs={viewabilityConfigCallbackPairs}
        refreshControl={feedRefreshControl}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={listFooter}
        renderItem={renderPostItem}
      />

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

export const FeedPanel = memo(FeedPanelInner);

const styles = StyleSheet.create({
  container: { flex: 1 },
  feedContent: {
    paddingBottom: 136,
  },
  feedContentCompact: {
    paddingBottom: 72,
  },
  loadingFooter: {
    alignItems: "center",
    padding: 16,
  },
  footerBar: {
    borderRadius: 6,
    height: 12,
    width: "45%",
  },
  skeletonRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  skeletonAvatar: {
    borderRadius: 19,
    height: 38,
    width: 38,
  },
  skeletonBody: {
    flex: 1,
    gap: 8,
  },
  skeletonAuthor: {
    borderRadius: 6,
    height: 13,
    width: 110,
  },
  skeletonLineLong: {
    borderRadius: 6,
    height: 13,
    width: "90%",
  },
  skeletonLineMed: {
    borderRadius: 6,
    height: 13,
    width: "62%",
  },
});
