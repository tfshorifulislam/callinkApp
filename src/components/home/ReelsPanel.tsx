import { SymbolView } from "expo-symbols";
import {
  Ellipsis,
  ExternalLink,
  Heart,
  MessageSquareMore,
} from "lucide-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { Brand } from "@/constants/brand";
import {
  usePostFriendships,
  type PostFriendshipStatus,
} from "@/hooks/use-post-friendships";
import { useTheme } from "@/hooks/use-theme";
import { recordAdClick, recordAdImpression } from "@/services/api/ads.api";
import {
  createFeedRefreshSeed,
  getPersonalizedFeed,
  hideFeedPost,
} from "@/services/api/feed.api";
import { FeedSessionController } from "@/services/api/feed-session";
import {
  deleteStatus,
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from "@/services/api/statuses.api";
import { blockUser, reportUser } from "@/services/api/users.api";
import {
  getStatusEditEpoch,
  isNetworkError,
  reconcileStatusEdits,
  subscribeStatusEdits,
} from "@/services/cache/offline-cache";
import type { Chat, StatusAuthor, StatusItem } from "@/types/chat";
import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { EditPostModal } from "./EditPostModal";
import { ShareStatusModal } from "./ShareStatusModal";
import { PostCommentsModal } from "./PostCommentsModal";
import { StatusVideoPlayer } from "@/components/shared/video/StatusVideoPlayer";
import { ExpandableText } from "@/components/shared/ExpandableText";
import { appendReelItems, ReelsFeedCoordinator } from "./reels-refresh";

const PAGE_LIMIT = 10;

// Bounded video player pool (max 3 initialized players): the current reel
// plus its immediate previous and next neighbors. Only the current reel
// plays with audio (`isActive`); the neighbors stay mounted with their
// players paused and buffered, so forward (10→11) and backward (10→9)
// swaps reuse an already-prepared player instead of mounting one from
// scratch. Reels outside this window have no player and no decoder.
const PRELOAD_BUFFER_SECONDS = 10;

// Anchored options menu (mirrors StatusPanel's own-post menu geometry).
const MENU_WIDTH = 190;
const MENU_ITEM_HEIGHT = 52;
const MENU_MARGIN = 12;
const MENU_GAP = 6;

type MenuAnchorNode = {
  measureInWindow: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
};

// Same reason set as the chat report flow (chat/[id].tsx). There is no
// post-level report endpoint; reporting reuses reportUser against the
// reel's author, with the post recorded in `details`.
const REPORT_REASONS = [
  "Spam",
  "Harassment",
  "Impersonation",
  "Inappropriate content",
  "Scam or fraud",
  "Other",
] as const;

const reelKeyExtractor = (item: StatusItem) => item.id;

function formatCount(count: number): string {
  if (count > 99) return "99+";
  return String(count);
}

type ReelsPanelProps = {
  currentUserId: string;
  chats: Chat[];
  isPaneActive: boolean;
  onOpenAuthorProfile?: (author: StatusAuthor) => void;
};

type ReelItemProps = {
  item: StatusItem;
  height: number;
  isMine: boolean;
  postFriendshipStatus: PostFriendshipStatus | undefined;
  postFriendshipActing: boolean;
  isActive: boolean;
  shouldMountPlayer: boolean;
  showSuggested: boolean;
  showSponsored: boolean;
  onToggleLike: (item: StatusItem) => void;
  onComment: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onAuthorPress: (author: StatusAuthor) => void;
  onFriendshipPress: (authorId: string) => void;
  onHidePost: (item: StatusItem) => void;
  onOpenMenu: (item: StatusItem) => void;
  registerMenuButton: (id: string, node: MenuAnchorNode | null) => void;
  muted: boolean;
  onToggleMute: () => void;
};

const ReelFriendshipButton = memo(function ReelFriendshipButton({
  authorId,
  authorName,
  status,
  acting,
  onPress,
}: {
  authorId: string;
  authorName: string;
  status: PostFriendshipStatus | undefined;
  acting: boolean;
  onPress: (authorId: string) => void;
}) {
  if (status === undefined) return null;
  if (status === "mutual" && !acting) return null;

  const isRequested = status === "pending_outgoing";
  const isIncoming = status === "pending_incoming";
  const isPrimary = !isRequested && status !== "mutual";
  const label = isRequested ? "Requested" : isIncoming ? "Accept" : "Mutual";

  return (
    <Pressable
      accessibilityLabel={
        isRequested
          ? `Cancel mutual request to ${authorName}`
          : isIncoming
            ? `Accept mutual request from ${authorName}`
            : `Send mutual request to ${authorName}`
      }
      accessibilityRole="button"
      accessibilityState={{ disabled: acting, busy: acting }}
      disabled={acting}
      hitSlop={6}
      onPress={() => onPress(authorId)}
      style={({ pressed }) => [
        styles.friendshipButton,
        isPrimary
          ? {
              backgroundColor: Brand.colors.primary,
              borderColor: Brand.colors.primary,
            }
          : {
              backgroundColor: "rgba(15, 23, 42, 0.72)",
              borderColor: "rgba(255, 255, 255, 0.45)",
            },
        (pressed || acting) && styles.friendshipButtonDimmed,
      ]}
    >
      {acting ? (
        <ActivityIndicator
          size="small"
          color={isPrimary ? Brand.colors.primaryForeground : "#FFFFFF"}
        />
      ) : (
        <Text
          style={[
            styles.friendshipButtonText,
            {
              color: isPrimary ? Brand.colors.primaryForeground : "#FFFFFF",
            },
          ]}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
});

const ReelItem = memo(function ReelItem({
  item,
  height,
  isMine,
  postFriendshipStatus,
  postFriendshipActing,
  isActive,
  shouldMountPlayer,
  showSuggested,
  showSponsored,
  onToggleLike,
  onComment,
  onShare,
  onAuthorPress,
  onFriendshipPress,
  onHidePost,
  onOpenMenu,
  onToggleMute,
  registerMenuButton,
  muted,
}: ReelItemProps) {
  const videoUri =
    resolveStatusMediaUrl(item.videoUrl) ?? item.videoUrl ?? undefined;
  const reacted = Boolean(item.reactedByMe);
  const reactionCount = item.reactionCount ?? 0;
  const commentCount = item.commentCount ?? 0;
  const caption = item.textContent?.trim();

  return (
    <View style={[styles.item, { height, backgroundColor: "#000000" }]}>
      {videoUri && shouldMountPlayer ? (
        <StatusVideoPlayer
          uri={videoUri}
          style={styles.videoFill}
          contentFit="cover"
          loop
          muted={muted}
          autoplay
          isActive={isActive}
          forwardBufferSeconds={PRELOAD_BUFFER_SECONDS}
        />
      ) : videoUri ? (
        // Not an active preload slot (the third/distant reel, or the
        // previous reel after swiping away): no player is mounted and
        // nothing is buffered for it. Show the loading indicator until
        // it becomes the current (or next) reel and its player mounts.
        <View style={styles.centeredFill}>
          <ActivityIndicator color="#FFFFFF" />
        </View>
      ) : (
        <View style={styles.centeredFill}>
          <Text style={[styles.fallbackText, { color: "#FFFFFF" }]}>
            Video unavailable
          </Text>
        </View>
      )}

      <View style={styles.bottomInfo}>
        <View style={styles.authorRow}>
          <Pressable
            accessibilityLabel={`View profile of ${item.author.name}`}
            accessibilityRole="button"
            hitSlop={4}
            onPress={() => onAuthorPress(item.author)}
            style={styles.authorIdentity}
          >
            <AvatarBadge
              uri={item.author.avatarUrl}
              name={item.author.name}
              size={40}
            />
            <Text numberOfLines={1} style={styles.authorName}>
              {item.author.name}
            </Text>
            {item.author.isVerified ? <VerifiedSeal size={16} /> : null}
          </Pressable>
          {!isMine ? (
            <ReelFriendshipButton
              authorId={item.userId}
              authorName={item.author.name}
              status={postFriendshipStatus}
              acting={postFriendshipActing}
              onPress={onFriendshipPress}
            />
          ) : null}
        </View>
        {showSponsored ? (
          <View style={styles.suggestedRow}>
            <Text style={styles.suggestedLabel}>Sponsored</Text>
          </View>
        ) : null}
        {showSuggested ? (
          <View style={styles.suggestedRow}>
            <Text style={styles.suggestedLabel}>Suggested for you</Text>
            <Pressable
              accessibilityLabel="Hide this suggested video"
              hitSlop={8}
              onPress={() => onHidePost(item)}
            >
              <Text style={styles.suggestedHideText}>Hide</Text>
            </Pressable>
          </View>
        ) : null}
        {caption ? (
          <ExpandableText
            text={caption}
            textStyle={styles.caption}
            theme={{ text: "#FFFFFF", textSecondary: "#FFFFFF" }}
          />
        ) : null}
      </View>

      <View style={styles.soundButtonWrap}>
        <Pressable
          accessibilityLabel={muted ? "Unmute video" : "Mute video"}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onToggleMute()}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}
        >
          <SymbolView
            name={{
              ios: muted ? "speaker.slash.fill" : "speaker.wave.2.fill",
              android: muted ? "volume_off" : "volume_up",
              web: muted ? "volume_off" : "volume_up",
            }}
            size={24}
            tintColor="#FFFFFF"
          />
        </Pressable>
      </View>

      <View style={styles.actionColumn}>
        <Pressable
          accessibilityLabel={reacted ? "Remove love" : "Love video"}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onToggleLike(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}
        >
          {reacted ? (
            <Heart size={26} color="#BFD535" fill="#BFD535" />
          ) : (
            <Heart size={26} color="#FFFFFF" />
          )}
          {reactionCount > 0 ? (
            <Text style={styles.actionCount}>{reactionCount}</Text>
          ) : null}
        </Pressable>

        <Pressable
          accessibilityLabel="View comments"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onComment(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}
        >
          <MessageSquareMore size={26} color="#FFFFFF" />
          {commentCount > 0 ? (
            <Text style={styles.actionCount}>{formatCount(commentCount)}</Text>
          ) : null}
        </Pressable>

        <Pressable
          accessibilityLabel="Share this video"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onShare(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}
        >
          <ExternalLink size={25} color="#FFFFFF" />
        </Pressable>

        <Pressable
          ref={(node) => {
            registerMenuButton(item.id, node);
          }}
          accessibilityLabel="More options"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onOpenMenu(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}
        >
          <Ellipsis size={24} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
});

export function ReelsPanel({
  currentUserId,
  chats,
  isPaneActive,
  onOpenAuthorProfile,
}: ReelsPanelProps) {
  const theme = useTheme();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const flatListRef = useRef<FlatList<StatusItem> | null>(null);
  const isDraggingRef = useRef(false);
  const [paneHeight, setPaneHeight] = useState(0);
  const prevPaneHeightRef = useRef(0);
  const itemHeight = paneHeight;

  const [items, setItems] = useState<StatusItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeIndexRef = useRef(0);
  const [videoMuted, setVideoMuted] = useState(true);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [commentsTarget, setCommentsTarget] = useState<{
    postId: string;
    postAuthorId?: string;
  } | null>(null);
  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === "active",
  );

  const authorIds = useMemo(() => items.map((item) => item.userId), [items]);
  const activeAuthorId = items[activeIndex]?.userId ?? null;
  const {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress,
    requestUnmutual,
  } = usePostFriendships({
    currentUserId,
    authorIds,
    activeAuthorId,
    isActive: isPaneActive && isAppActive,
  });

  // Same personalized feed as Status (cursor pagination, hide), with
  // the backend video-only filter so Reels receives only video posts.
  // Ranking/categories (mutual/recommended/public) are entirely
  // backend-owned.
  const hiddenIdsRef = useRef<Set<string>>(new Set()); // hidden this session; in-flight responses must not resurrect them
  const itemsRef = useRef<StatusItem[]>([]);
  // Keep an isolated FeedSessionController for Reels so refresh sessions,
  // pagination cursors, and stale response rejection never leak across panes.
  const feedSessionRef = useRef(new FeedSessionController());
  const mountedRef = useRef(true);
  const pendingScrollResetRef = useRef(false);
  const coordinatorRef = useRef<ReelsFeedCoordinator<StatusItem> | null>(null);

  // Love serialization (mirrors StatusPanel): per-post request chain so
  // rapid taps cannot race; latest tap wins, rollback only on its failure.
  const likeSeqRef = useRef<Map<string, number>>(new Map()); // latest tap sequence
  const likePendingRef = useRef<Map<string, number>>(new Map()); // unsettled taps
  const likeChainRef = useRef<Map<string, Promise<void>>>(new Map()); // serialized requests
  const likeOptimisticRef = useRef<
    Map<string, { reacted: boolean; count: number }>
  >(new Map());
  const likeBaseRef = useRef<Map<string, { reacted: boolean; count: number }>>(
    new Map(),
  );

  // Options menu (mirrors StatusPanel): anchored to the tapped 3-dot button.
  const [menuTarget, setMenuTarget] = useState<StatusItem | null>(null);
  const [editTarget, setEditTarget] = useState<StatusItem | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const menuButtonRefs = useRef<Map<string, MenuAnchorNode>>(new Map());

  // --- Sponsored-event tracking (mirrors StatusPanel) ---------------------
  const adImpressionSeenRef = useRef<Set<string>>(new Set());
  const adClickSeenRef = useRef<Set<string>>(new Set());

  const recordAdImpressionOnce = useCallback((item: StatusItem) => {
    const campaignId = item.sponsoredCampaignId;
    if (!campaignId) return;
    const key = `${campaignId}:${item.id}`;
    if (adImpressionSeenRef.current.has(key)) return;
    adImpressionSeenRef.current.add(key);
    void recordAdImpression({ campaignId, postId: item.id }).catch(
      () => undefined,
    );
  }, []);

  const recordAdClickOnce = useCallback((item: StatusItem) => {
    const campaignId = item.sponsoredCampaignId;
    if (!campaignId) return;
    const key = `${campaignId}:${item.id}`;
    if (adClickSeenRef.current.has(key)) return;
    adClickSeenRef.current.add(key);
    void recordAdClick({ campaignId, postId: item.id }).catch(() => undefined);
  }, []);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    const prev = prevPaneHeightRef.current;
    prevPaneHeightRef.current = paneHeight;
    if (
      prev > 0 &&
      paneHeight > 0 &&
      Math.abs(paneHeight - prev) > 0.01 &&
      !isDraggingRef.current
    ) {
      flatListRef.current?.scrollToOffset({
        offset: activeIndexRef.current * paneHeight,
        animated: false,
      });
    }
  }, [paneHeight]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      setIsAppActive(next === "active");
    });
    return () => sub.remove();
  }, []);

  const getCoordinator = useCallback(() => {
    if (!coordinatorRef.current) {
      coordinatorRef.current = new ReelsFeedCoordinator<StatusItem>({
        session: feedSessionRef.current,
        createSeed: createFeedRefreshSeed,
        fetchPage: ({ cursor, seed }) =>
          getPersonalizedFeed({
            cursor: cursor ?? undefined,
            limit: PAGE_LIMIT,
            type: "video",
            seed,
          }),
        hiddenIds: hiddenIdsRef.current,
        getCurrentItems: () => itemsRef.current,
        isNetworkError,
        isMounted: () => mountedRef.current,
        reconcileItems: reconcileStatusEdits,
        getEditEpoch: getStatusEditEpoch,
      });
    }
    return coordinatorRef.current;
  }, []);

  const runFirstPageLoad = useCallback(
    async (mode: "initial" | "refresh") => {
      await getCoordinator().loadFirstPage(mode, {
        onStart: (startedMode) => {
          if (startedMode === "refresh") {
            setRefreshing(true);
            setLoadingMore(false);
            setRefreshError(null);
          } else {
            setLoading(true);
            setLoadingMore(false);
            setError(null);
            setRefreshError(null);
          }
        },
        onCommit: ({ items: nextItems, shouldResetScroll }) => {
          pendingScrollResetRef.current = shouldResetScroll;
          activeIndexRef.current = 0;
          setItems(nextItems);
          setActiveIndex(0);
          setError(null);
          setRefreshError(null);
        },
        onError: ({ message, hasExistingItems }) => {
          if (hasExistingItems) {
            setRefreshError(message);
          } else {
            setError(message);
          }
        },
        onFinish: () => {
          setLoading(false);
          setRefreshing(false);
        },
      });
    },
    [getCoordinator],
  );

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled && mountedRef.current) {
        void runFirstPageLoad("initial");
      }
    });
    return () => {
      cancelled = true;
      mountedRef.current = false;
    };
  }, [runFirstPageLoad]);

  // After a first-page load or pull-to-refresh commits new items, jump the
  // FlatList back to offset 0 cleanly so scroll position, activeIndex (0),
  // and the single playing StatusVideoPlayer remain synchronized.
  useEffect(() => {
    if (!pendingScrollResetRef.current) return;
    pendingScrollResetRef.current = false;
    if (items.length > 0 && itemHeight > 0) {
      flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [items, itemHeight]);

  useEffect(() => {
    return subscribeStatusEdits((edited) => {
      setItems((prev) =>
        prev.map((s) =>
          s.id === edited.id
            ? { ...s, textContent: edited.textContent ?? null }
            : s,
        ),
      );
    });
  }, []);

  const handleRefresh = useCallback(() => {
    void runFirstPageLoad("refresh");
  }, [runFirstPageLoad]);

  const handleRetry = useCallback(() => {
    void runFirstPageLoad(itemsRef.current.length > 0 ? "refresh" : "initial");
  }, [runFirstPageLoad]);

  const handleEndReached = useCallback(() => {
    void getCoordinator().loadMore({
      onStart: () => {
        setLoadingMore(true);
      },
      onCommit: ({ additions }) => {
        if (additions.length === 0) return;
        setItems(
          (prev) =>
            appendReelItems(
              prev,
              additions,
              new Set(),
              hiddenIdsRef.current,
            ).items,
        );
        setRefreshError(null);
      },
      onError: ({ message, isOffline }) => {
        if (isOffline) {
          setRefreshError(message);
        }
      },
      onFinish: () => {
        setLoadingMore(false);
      },
    });
  }, [getCoordinator]);

  const syncSettledPage = useCallback(
    (offsetY: number) => {
      if (itemHeight <= 0 || itemsRef.current.length === 0) return;
      const nextIndex = Math.max(
        0,
        Math.min(
          itemsRef.current.length - 1,
          Math.round(offsetY / itemHeight),
        ),
      );
      setActiveIndex((prev) => (prev === nextIndex ? prev : nextIndex));
      const item = itemsRef.current[nextIndex];
      if (item?.feedSource === "sponsored") {
        recordAdImpressionOnce(item);
      }
    },
    [itemHeight, recordAdImpressionOnce],
  );

  const handleScrollBeginDrag = useCallback(() => {
    isDraggingRef.current = true;
  }, []);

  const handleScrollEndDrag = useCallback(
    (event: {
      nativeEvent: {
        contentOffset: { y: number };
        targetContentOffset?: { y: number };
      };
    }) => {
      isDraggingRef.current = false;
      // On iOS, if the user stops dragging at an exact page boundary without
      // momentum (willDecelerate === false), onMomentumScrollEnd does not fire.
      if (
        Platform.OS === "ios" &&
        event.nativeEvent.targetContentOffset &&
        Math.abs(
          event.nativeEvent.contentOffset.y -
            event.nativeEvent.targetContentOffset.y,
        ) < 0.5
      ) {
        syncSettledPage(event.nativeEvent.targetContentOffset.y);
      }
    },
    [syncSettledPage],
  );

  const handleMomentumScrollEnd = useCallback(
    (event: { nativeEvent: { contentOffset: { y: number } } }) => {
      if (isDraggingRef.current) return;
      syncSettledPage(event.nativeEvent.contentOffset.y);
    },
    [syncSettledPage],
  );

  // Hides a reel: optimistic removal, then POST /feed/:postId/hide,
  // rolling back to the original index on failure. Used by the inline
  // "Hide" affordance on recommended reels and by Hide Post in the
  // options menu (any reel) — mirrors StatusPanel.handleHideFeedPost.
  const handleHideFeedPost = useCallback((post: StatusItem) => {
    const index = itemsRef.current.findIndex((s) => s.id === post.id);
    if (index < 0) return;
    const removed = itemsRef.current[index];
    hiddenIdsRef.current.add(post.id);
    setItems((prev) => prev.filter((s) => s.id !== post.id));
    setActiveIndex((prev) => {
      const nextLength = Math.max(0, itemsRef.current.length - 1);
      if (index < prev) return prev - 1;
      return Math.min(prev, Math.max(0, nextLength - 1));
    });
    void hideFeedPost(post.id).catch((err) => {
      hiddenIdsRef.current.delete(post.id);
      setItems((prev) =>
        prev.some((s) => s.id === removed.id)
          ? prev
          : [...prev.slice(0, index), removed, ...prev.slice(index)],
      );
      Alert.alert(
        "Feed",
        err instanceof Error
          ? err.message
          : "Couldn't hide this video. Please try again.",
      );
    });
  }, []);

  // Same serialized optimistic Love behavior as StatusPanel: every tap
  // flips UI immediately from the latest optimistic state; requests are
  // chained per post with absolute desired state; a response applies
  // only if it belongs to the latest tap; failure of the latest tap
  // rolls back to the pre-burst base state.
  const handleToggleLike = useCallback(
    (item: StatusItem) => {
      // A Love tap on a sponsored reel is its click signal (tracked
      // separately from organic engagement, once per session).
      if (item.feedSource === "sponsored") recordAdClickOnce(item);
      const id = item.id;
      const current = likeOptimisticRef.current.get(id) ?? {
        reacted: Boolean(item.reactedByMe),
        count: item.reactionCount ?? 0,
      };
      const desired = !current.reacted;
      const nextCount = Math.max(0, current.count + (desired ? 1 : -1));

      const pending = likePendingRef.current.get(id) ?? 0;
      if (pending === 0) {
        likeBaseRef.current.set(id, current);
      }
      const seq = (likeSeqRef.current.get(id) ?? 0) + 1;
      likeSeqRef.current.set(id, seq);
      likePendingRef.current.set(id, pending + 1);
      likeOptimisticRef.current.set(id, { reacted: desired, count: nextCount });

      setItems((prev) =>
        prev.map((s) =>
          s.id === id
            ? { ...s, reactedByMe: desired, reactionCount: nextCount }
            : s,
        ),
      );

      const previous = likeChainRef.current.get(id) ?? Promise.resolve();
      let run: Promise<void>;
      run = previous.then(async () => {
        try {
          const res = await toggleStatusReaction(id, desired);
          if (likeSeqRef.current.get(id) === seq) {
            const authoritative = {
              reacted: res.reactedByMe,
              count: res.reactionCount,
            };
            likeOptimisticRef.current.set(id, authoritative);
            setItems((prev) =>
              prev.map((s) =>
                s.id === id
                  ? {
                      ...s,
                      reactedByMe: authoritative.reacted,
                      reactionCount: authoritative.count,
                    }
                  : s,
              ),
            );
          }
        } catch {
          if (likeSeqRef.current.get(id) === seq) {
            const base = likeBaseRef.current.get(id) ?? current;
            likeOptimisticRef.current.set(id, base);
            setItems((prev) =>
              prev.map((s) =>
                s.id === id
                  ? {
                      ...s,
                      reactedByMe: base.reacted,
                      reactionCount: base.count,
                    }
                  : s,
              ),
            );
          }
        } finally {
          const remaining = (likePendingRef.current.get(id) ?? 1) - 1;
          if (remaining <= 0) {
            likePendingRef.current.delete(id);
            likeBaseRef.current.delete(id);
          } else {
            likePendingRef.current.set(id, remaining);
          }
          if (likeChainRef.current.get(id) === run) {
            likeChainRef.current.delete(id);
          }
        }
      });
      likeChainRef.current.set(id, run);
    },
    [recordAdClickOnce],
  );

  // --- 3-dot options menu (mirrors StatusPanel's own-post menu) ----------
  const closeMenu = useCallback(() => {
    setMenuTarget(null);
    setMenuAnchor(null);
  }, []);

  const openMenu = useCallback((item: StatusItem) => {
    const node = menuButtonRefs.current.get(item.id);
    if (node) {
      node.measureInWindow((x, y, width, height) => {
        setMenuAnchor({ x, y, width, height });
        setMenuTarget(item);
      });
    } else {
      setMenuAnchor(null);
      setMenuTarget(item);
    }
  }, []);

  const registerMenuButton = useCallback(
    (id: string, node: MenuAnchorNode | null) => {
      if (node) {
        menuButtonRefs.current.set(id, node);
      } else {
        menuButtonRefs.current.delete(id);
      }
    },
    [],
  );

  // Removes matching reels and keeps the active index pointing at a live
  // item (same clamp approach as handleHideFeedPost).
  const removeReelsWhere = useCallback(
    (matches: (s: StatusItem) => boolean) => {
      const current = itemsRef.current;
      setItems((prev) => prev.filter((s) => !matches(s)));
      setActiveIndex((prev) => {
        const removedBefore = current.slice(0, prev).filter(matches).length;
        const removedTotal = current.filter(matches).length;
        const nextLength = Math.max(0, current.length - removedTotal);
        return Math.min(
          Math.max(0, prev - removedBefore),
          Math.max(0, nextLength - 1),
        );
      });
    },
    [],
  );

  const handleHidePostFromMenu = useCallback(
    (item: StatusItem) => {
      closeMenu();
      handleHideFeedPost(item);
    },
    [closeMenu, handleHideFeedPost],
  );

  const handleEditReel = useCallback(
    (item: StatusItem) => {
      closeMenu();
      setEditTarget(item);
    },
    [closeMenu],
  );

  // Same confirmation + copy as StatusPanel.confirmDelete.
  const confirmDelete = useCallback(
    (item: StatusItem) => {
      closeMenu();
      Alert.alert(
        "Delete post?",
        "This post will be removed for everyone.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  await deleteStatus(item.id);
                  removeReelsWhere((s) => s.id === item.id);
                } catch (err) {
                  Alert.alert(
                    "Could not delete",
                    err instanceof Error ? err.message : "Please try again.",
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [closeMenu, removeReelsWhere],
  );

  // No post-level report endpoint exists; reuse the existing user report
  // API (same reasons/feedback copy as the chat report flow).
  const handleReportReel = useCallback(
    (item: StatusItem) => {
      closeMenu();
      Alert.alert("Report", "Choose a reason", [
        ...REPORT_REASONS.map((reason) => ({
          text: reason,
          onPress: () => {
            void reportUser(item.userId, {
              reason,
              details: `Reported from Reels (status ${item.id})`,
            })
              .then(() => {
                Alert.alert(
                  "Report submitted",
                  "Thank you. Our team will review your report.",
                );
              })
              .catch((err) => {
                Alert.alert(
                  "Report failed",
                  err instanceof Error
                    ? err.message
                    : "Could not submit report.",
                );
              });
          },
        })),
        { text: "Cancel", style: "cancel" as const },
      ]);
    },
    [closeMenu],
  );

  // "Hide User" reuses the existing block API: the personalized feed
  // excludes blocked authors, and the author's loaded reels are removed
  // from the current feed immediately.
  const confirmHideUser = useCallback(
    (item: StatusItem) => {
      closeMenu();
      Alert.alert(
        "Hide user?",
        `Videos from @${item.author.username} will no longer appear in your feed.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Hide User",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  await blockUser(item.userId);
                  removeReelsWhere((s) => s.userId === item.userId);
                  Alert.alert(
                    "User hidden",
                    "You won't see this user's videos anymore.",
                  );
                } catch (err) {
                  Alert.alert(
                    "Could not hide user",
                    err instanceof Error ? err.message : "Please try again.",
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [closeMenu, removeReelsWhere],
  );

  const handleUnmutualFromMenu = useCallback(
    (item: StatusItem) => {
      closeMenu();
      requestUnmutual(item.userId, item.author.name);
    },
    [closeMenu, requestUnmutual],
  );

  // Comments reuse the Status post comment system (PostCommentsModal):
  // the target post's comments open in the shared modal, and the modal's
  // authoritative count is synced back onto the reel item.
  const handleOpenComments = useCallback((item: StatusItem) => {
    setCommentsTarget({ postId: item.id, postAuthorId: item.userId });
  }, []);

  const handleCommentCountChange = useCallback(
    (postId: string, commentCount: number) => {
      setItems((prev) =>
        prev.map((s) => (s.id === postId ? { ...s, commentCount } : s)),
      );
    },
    [],
  );

  const handleShare = useCallback((item: StatusItem) => {
    setShareTarget(item);
  }, []);

  const handleToggleMute = useCallback(() => {
    setVideoMuted((prev) => !prev);
  }, []);

  const handleAuthorPress = useCallback(
    (author: StatusAuthor) => {
      onOpenAuthorProfile?.(author);
    },
    [onOpenAuthorProfile],
  );

  const renderReelItem = useCallback(
    ({ item, index }: { item: StatusItem; index: number }) => (
      <ReelItem
        item={item}
        height={itemHeight}
        isMine={item.userId === currentUserId}
        postFriendshipStatus={friendshipByUser[item.userId]?.status}
        postFriendshipActing={friendshipActingIds.has(item.userId)}
        // Bounded player pool: mount players for the current reel and its
        // immediate neighbors (±1) so forward and backward swaps reuse an
        // already-initialized player instead of mounting one from scratch.
        // Only the active reel plays (`isActive`); neighbors stay paused.
        // At most 3 players are ever initialized, and reels outside the
        // window show a placeholder until they enter it.
        isActive={
          isPaneActive &&
          isAppActive &&
          index === activeIndex &&
          commentsTarget === null &&
          editTarget === null
        }
        shouldMountPlayer={
          isPaneActive && Math.abs(index - activeIndex) <= 1
        }
        showSuggested={
          item.feedSource === "recommended" && item.userId !== currentUserId
        }
        showSponsored={item.feedSource === "sponsored"}
        onToggleLike={handleToggleLike}
        onComment={handleOpenComments}
        onShare={handleShare}
        onAuthorPress={handleAuthorPress}
        onFriendshipPress={handleFriendshipPress}
        onHidePost={handleHideFeedPost}
        onOpenMenu={openMenu}
        onToggleMute={handleToggleMute}
        muted={videoMuted}
        registerMenuButton={registerMenuButton}
      />
    ),
    [
      itemHeight,
      isPaneActive,
      isAppActive,
      activeIndex,
      commentsTarget,
      editTarget,
      currentUserId,
      friendshipByUser,
      friendshipActingIds,
      handleToggleLike,
      handleOpenComments,
      handleShare,
      handleToggleMute,
      handleAuthorPress,
      handleFriendshipPress,
      handleHideFeedPost,
      openMenu,
      registerMenuButton,
      videoMuted,
    ],
  );

  const getItemLayout = useCallback(
    (_data: ArrayLike<StatusItem> | null | undefined, index: number) => ({
      length: itemHeight,
      offset: itemHeight * index,
      index,
    }),
    [itemHeight],
  );

  const handleContainerLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const h = event.nativeEvent.layout.height;
      if (h <= 0) return;
      setPaneHeight((prev) => (Math.abs(h - prev) > 0.01 ? h : prev));
    },
    [],
  );

  // Anchor the options menu to the 3-dot button that opened it, clamped
  // inside the window (same math as StatusPanel).
  const menuIsOwn =
    menuTarget !== null &&
    Boolean(currentUserId) &&
    menuTarget.userId === currentUserId;
  const menuHasUnmutual =
    !menuIsOwn &&
    menuTarget !== null &&
    friendshipByUser[menuTarget.userId]?.status === "mutual";
  const menuUnmutualActing =
    menuTarget !== null && friendshipActingIds.has(menuTarget.userId);
  // Owner: Hide Post / Edit Post / Delete Post. Others: Hide Post / (Unmutual) / Report / Hide User.
  const menuHeight =
    (menuIsOwn ? 3 : 3 + (menuHasUnmutual ? 1 : 0)) * MENU_ITEM_HEIGHT;
  const effectiveAnchor = menuAnchor ?? {
    x: windowWidth,
    y: MENU_MARGIN + 56,
    width: 0,
    height: 0,
  };
  const menuLeft = Math.min(
    Math.max(
      effectiveAnchor.x + effectiveAnchor.width - MENU_WIDTH,
      MENU_MARGIN,
    ),
    Math.max(MENU_MARGIN, windowWidth - MENU_WIDTH - MENU_MARGIN),
  );
  const belowMenuTop = effectiveAnchor.y + effectiveAnchor.height + MENU_GAP;
  const rawMenuTop =
    belowMenuTop + menuHeight <= windowHeight - MENU_MARGIN
      ? belowMenuTop
      : effectiveAnchor.y - menuHeight - MENU_GAP;
  const menuTop = Math.min(
    Math.max(rawMenuTop, MENU_MARGIN),
    Math.max(MENU_MARGIN, windowHeight - menuHeight - MENU_MARGIN),
  );

  const reelsRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={handleRefresh}
        tintColor="#FFFFFF"
        colors={[Brand.colors.primary]}
      />
    ),
    [refreshing, handleRefresh],
  );

  return (
    <View
      style={[styles.container, { backgroundColor: "#000000" }]}
      onLayout={handleContainerLayout}
    >
      {(loading && items.length === 0) || itemHeight <= 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : (
        <FlatList
          ref={flatListRef}
          style={styles.container}
          data={items}
          extraData={activeIndex}
          keyExtractor={reelKeyExtractor}
          renderItem={renderReelItem}
          getItemLayout={getItemLayout}
          pagingEnabled
          // iOS RefreshControl requires top bounce to trigger at offset 0.
          bounces={Platform.OS === "ios"}
          alwaysBounceVertical={Platform.OS === "ios"}
          overScrollMode="never"
          showsVerticalScrollIndicator={false}
          refreshControl={reelsRefreshControl}
          initialNumToRender={3}
          windowSize={5}
          maxToRenderPerBatch={3}
          removeClippedSubviews={false}
          onScrollBeginDrag={handleScrollBeginDrag}
          onScrollEndDrag={handleScrollEndDrag}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onEndReached={handleEndReached}
          onEndReachedThreshold={2}
          ListEmptyComponent={
            error ? (
              <View style={[styles.centeredFill, { height: itemHeight }]}>
                <Text style={[styles.emptyTitle, { color: "#FFFFFF" }]}>
                  {error}
                </Text>
                <Pressable
                  onPress={handleRetry}
                  style={[styles.retryButton, { borderColor: theme.border }]}
                >
                  <Text style={[styles.retryText, { color: "#FFFFFF" }]}>
                    Retry
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={[styles.centeredFill, { height: itemHeight }]}>
                <Text style={[styles.emptyTitle, { color: "#FFFFFF" }]}>
                  No videos yet
                </Text>
                <Text style={[styles.emptySub, { color: "#CBD5E1" }]}>
                  Videos posted on QMeet will appear here.
                </Text>
              </View>
            )
          }
        />
      )}

      {refreshError && items.length > 0 ? (
        <View style={styles.refreshErrorOverlay} pointerEvents="box-none">
          <View style={styles.refreshErrorPill}>
            <Text style={styles.refreshErrorText}>{refreshError}</Text>
            <Pressable
              accessibilityLabel="Retry refreshing reels"
              accessibilityRole="button"
              hitSlop={8}
              onPress={handleRetry}
              style={styles.refreshErrorAction}
            >
              <Text style={styles.refreshErrorActionText}>Retry</Text>
            </Pressable>
            <Pressable
              accessibilityLabel="Dismiss refresh error"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setRefreshError(null)}
              style={styles.refreshErrorAction}
            >
              <Text style={styles.refreshErrorDismissText}>Dismiss</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {loadingMore && items.length > 0 && activeIndex >= items.length - 1 ? (
        <View pointerEvents="none" style={styles.footerOverlay}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : null}

      {/* Ellipsis options: Hide Post / Edit Post / Delete Post (owner only);
          Report / Hide User preserved for other users' reels. */}
      <Modal
        visible={Boolean(menuTarget)}
        animationType="fade"
        transparent
        onRequestClose={closeMenu}
      >
        <View style={styles.menuBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeMenu}
            accessibilityRole="button"
            accessibilityLabel="Close menu"
          />
          <View
            style={[
              styles.menuCard,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                left: menuLeft,
                top: menuTop,
                width: MENU_WIDTH,
              },
            ]}
          >
            {menuTarget ? (
              <>
                <Pressable
                  onPress={() => handleHidePostFromMenu(menuTarget)}
                  style={styles.menuItem}
                >
                  <Text style={[styles.menuItemText, { color: theme.text }]}>
                    Hide Post
                  </Text>
                </Pressable>
                {menuIsOwn ? (
                  <>
                    <Pressable
                      onPress={() => handleEditReel(menuTarget)}
                      style={styles.menuItem}
                    >
                      <Text
                        style={[styles.menuItemText, { color: theme.text }]}
                      >
                        Edit Post
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => confirmDelete(menuTarget)}
                      style={styles.menuItem}
                    >
                      <Text
                        style={[styles.menuItemDanger, { color: theme.error }]}
                      >
                        Delete Post
                      </Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    {menuHasUnmutual ? (
                      <Pressable
                        disabled={menuUnmutualActing}
                        onPress={() => handleUnmutualFromMenu(menuTarget)}
                        style={styles.menuItem}
                      >
                        <View style={styles.menuItemRow}>
                          <Text
                            style={[
                              styles.menuItemText,
                              {
                                color: theme.text,
                                opacity: menuUnmutualActing ? 0.5 : 1,
                              },
                            ]}
                          >
                            Unmutual
                          </Text>
                          {menuUnmutualActing ? (
                            <ActivityIndicator
                              size="small"
                              color={theme.textSecondary}
                            />
                          ) : null}
                        </View>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() => handleReportReel(menuTarget)}
                      style={styles.menuItem}
                    >
                      <Text
                        style={[styles.menuItemText, { color: theme.text }]}
                      >
                        Report
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => confirmHideUser(menuTarget)}
                      style={styles.menuItem}
                    >
                      <Text
                        style={[styles.menuItemDanger, { color: theme.error }]}
                      >
                        Hide User
                      </Text>
                    </Pressable>
                  </>
                )}
              </>
            ) : null}
          </View>
        </View>
      </Modal>

      <ShareStatusModal
        visible={shareTarget !== null}
        status={shareTarget}
        chats={chats}
        onClose={() => setShareTarget(null)}
      />

      <PostCommentsModal
        visible={Boolean(commentsTarget)}
        postId={commentsTarget?.postId ?? null}
        postAuthorId={commentsTarget?.postAuthorId ?? null}
        onClose={() => setCommentsTarget(null)}
        onCommentCountChange={handleCommentCountChange}
        onAuthorPress={handleAuthorPress}
      />

      <EditPostModal
        visible={editTarget !== null}
        post={editTarget}
        currentUserId={currentUserId}
        onClose={() => setEditTarget(null)}
      />
    </View>
  );
}

const textShadow = {
  textShadowColor: "rgba(0,0,0,0.55)",
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 3,
} as const;

const styles = StyleSheet.create({
  container: { flex: 1 },
  item: { width: "100%", overflow: "hidden" },
  videoFill: { flex: 1 },
  centered: {
    alignItems: "center",
    flex: 1,
    gap: 10,
    justifyContent: "center",
    padding: 24,
  },
  centeredFill: {
    alignItems: "center",
    flex: 1,
    gap: 6,
    justifyContent: "center",
    padding: 24,
  },
  fallbackText: { fontSize: 13 },
  bottomInfo: {
    bottom: 20,
    left: 14,
    position: "absolute",
    right: 86,
  },
  authorRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  authorIdentity: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 10,
    minWidth: 0,
  },
  friendshipButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
    justifyContent: "center",
    minHeight: 28,
    minWidth: 70,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  friendshipButtonDimmed: {
    opacity: 0.72,
  },
  friendshipButtonText: {
    fontSize: 12,
    fontWeight: "700",
  },
  authorName: {
    ...textShadow,
    color: "#FFFFFF",
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "700",
  },
  caption: {
    ...textShadow,
    color: "#FFFFFF",
    fontSize: 13,
    marginTop: 6,
  },
  seeMoreText: {
    ...textShadow,
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
    marginTop: 2,
  },
  soundButtonWrap: {
    left: 14,
    position: "absolute",
    top: 14,
    zIndex: 5,
  },

  actionColumn: {
    alignItems: "center",
    bottom: 20,
    gap: 18,
    position: "absolute",
    right: 10,
  },
  actionButton: {
    alignItems: "center",
  },
  actionButtonPressed: { transform: [{ scale: 0.88 }] },
  actionLabel: {
    ...textShadow,
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 2,
  },
  actionCount: {
    ...textShadow,
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 2,
  },
  footerOverlay: {
    alignItems: "center",
    bottom: 12,
    left: 0,
    position: "absolute",
    right: 0,
  },
  suggestedRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 6,
  },
  suggestedLabel: {
    ...textShadow,
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  suggestedHideText: {
    ...textShadow,
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  emptyTitle: { fontSize: 15, fontWeight: "700", textAlign: "center" },
  emptySub: { fontSize: 13, textAlign: "center" },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: { fontSize: 13, fontWeight: "600" },
  refreshErrorOverlay: {
    alignItems: "center",
    left: 16,
    position: "absolute",
    right: 16,
    top: 14,
    zIndex: 50,
  },
  refreshErrorPill: {
    alignItems: "center",
    backgroundColor: "rgba(15, 23, 42, 0.9)",
    borderColor: "rgba(255, 255, 255, 0.2)",
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  refreshErrorText: {
    color: "#FFFFFF",
    flexShrink: 1,
    fontSize: 13,
    fontWeight: "600",
  },
  refreshErrorAction: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  refreshErrorActionText: {
    color: Brand.colors.primary,
    fontSize: 13,
    fontWeight: "700",
  },
  refreshErrorDismissText: {
    color: "#CBD5E1",
    fontSize: 12,
    fontWeight: "600",
  },
  menuBackdrop: {
    backgroundColor: "rgba(0,0,0,0.35)",
    flex: 1,
  },
  menuCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
    overflow: "hidden",
    position: "absolute",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    zIndex: 1000,
  },
  menuItem: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuItemRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  menuItemText: {
    fontSize: 15,
    fontWeight: "600",
  },
  menuItemDanger: {
    fontSize: 15,
    fontWeight: "600",
  },
});
