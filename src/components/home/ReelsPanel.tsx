import { SymbolView } from "expo-symbols";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import { useNavBarScrollHandler } from "@/components/shared/navigation/NavBarVisibility";
import { recordAdClick, recordAdImpression } from "@/services/api/ads.api";
import {
  getPersonalizedFeed,
  hideFeedPost,
  sendFeedImpressions,
  type PersonalizedFeedPage,
} from "@/services/api/feed.api";
import {
  deleteStatus,
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from "@/services/api/statuses.api";
import { blockUser, reportUser } from "@/services/api/users.api";
import {
  enqueuePendingFeedImpressions,
  getMemoryCachedJson,
  loadPendingFeedImpressions,
  removePendingFeedImpressions,
  runDeduped,
  setMemoryCachedJson,
} from "@/services/cache/offline-cache";
import type { Chat, StatusAuthor, StatusItem } from "@/types/chat";
import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { ShareStatusModal } from "./ShareStatusModal";
import { FilledHeartIcon } from "./StatusPanel";
import { StatusVideoPlayer } from "@/components/shared/video/StatusVideoPlayer";

const PAGE_LIMIT = 10;
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 60 };

// Strict preload budget: at most two live players exist at any time —
// the current reel plus the next one. Both are capped at
// PRELOAD_BUFFER_SECONDS maximum forward buffer (the current video's
// buffer is not raised after playback starts; streamed ranges only,
// never a full-file download). The next reel additionally stays paused
// until it becomes current. The third/distant reel never gets a player;
// swiping to it mounts one on demand and shows the loading indicator
// until it is ready. Repeated mid-playback stalls of the current reel
// pause next-slot preloading for PRELOAD_PAUSE_MS (poor network), then
// preloading resumes on its own.
const PRELOAD_BUFFER_SECONDS = 10;
const STALL_WINDOW_MS = 20000;
const STALL_THRESHOLD = 2;
const PRELOAD_PAUSE_MS = 30000;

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

type ViewTokenLike = {
  item: unknown;
  index: number | null | undefined;
  isViewable: boolean;
};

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
  onOpenChatWithUser: (userId: string) => void;
};

type ReelItemProps = {
  item: StatusItem;
  height: number;
  isActive: boolean;
  shouldMountPlayer: boolean;
  showSuggested: boolean;
  showSponsored: boolean;
  onToggleLike: (item: StatusItem) => void;
  onComment: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onAuthorPress: (author: StatusAuthor) => void;
  onHidePost: (item: StatusItem) => void;
  onOpenMenu: (item: StatusItem) => void;
  registerMenuButton: (id: string, node: MenuAnchorNode | null) => void;
  muted: boolean;
  onToggleMute: () => void;
  /** Mid-playback stall of this reel (poor-network signal for preloading). */
  onPlaybackStall: (itemId: string) => void;
};

const ReelItem = memo(function ReelItem({
  item,
  height,
  isActive,
  shouldMountPlayer,
  showSuggested,
  showSponsored,
  onToggleLike,
  onComment,
  onShare,
  onAuthorPress,
  onHidePost,
  onOpenMenu,
  onToggleMute,
  onPlaybackStall,
  registerMenuButton,
  muted,
}: ReelItemProps) {
  const videoUri =
    resolveStatusMediaUrl(item.videoUrl) ?? item.videoUrl ?? undefined;
  const reacted = Boolean(item.reactedByMe);
  const reactionCount = item.reactionCount ?? 0;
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
          onPlaybackStall={() => onPlaybackStall(item.id)}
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
        <Pressable
          accessibilityLabel={`View profile of ${item.author.name}`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => onAuthorPress(item.author)}
          style={styles.authorRow}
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
          <Text numberOfLines={2} style={styles.caption}>
            {caption}
          </Text>
        ) : null}
      </View>

      <View style={styles.actionColumn}>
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
            <FilledHeartIcon size={25} color="#BFD535" />
          ) : (
            <SymbolView
              name={{
                ios: "heart",
                android: "favorite_border",
                web: "favorite_border",
              }}
              size={25}
              tintColor="#FFFFFF"
            />
          )}
          {reactionCount > 0 ? (
            <Text style={styles.actionCount}>{formatCount(reactionCount)}</Text>
          ) : null}
        </Pressable>

        <Pressable
          accessibilityLabel="Message the author"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onComment(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}
        >
          <SymbolView
            name={{
              ios: "bubble.left.fill",
              android: "chat_bubble",
              web: "chat_bubble",
            }}
            size={26}
            tintColor="#FFFFFF"
          />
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
          <SymbolView
            name={{
              ios: "square.and.arrow.up",
              android: "share",
              web: "share",
            }}
            size={26}
            tintColor="#FFFFFF"
          />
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
          <SymbolView
            name={{
              ios: "ellipsis",
              android: "more_vert",
              web: "more_vert",
            }}
            size={24}
            tintColor="#FFFFFF"
          />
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
  onOpenChatWithUser,
}: ReelsPanelProps) {
  const theme = useTheme();
  const reelsScrollHandler = useNavBarScrollHandler("reels");
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const [paneHeight, setPaneHeight] = useState(0);
  const itemHeight = paneHeight > 0 ? paneHeight : windowHeight;

  const [items, setItems] = useState<StatusItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [videoMuted, setVideoMuted] = useState(true);
  // Poor-network preload pause (see handlePlaybackStall): while true,
  // only the current reel gets a player; next-slot preloading resumes
  // automatically after PRELOAD_PAUSE_MS.
  const [isPreloadPaused, setIsPreloadPaused] = useState(false);
  const stallTimestampsRef = useRef<number[]>([]);
  const preloadResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === "active",
  );

  // Same personalized feed as Status (cursor pagination, impressions,
  // hide), with the backend video-only filter so Reels receives only
  // video posts. Ranking/categories (mutual/recommended/public) are
  // entirely backend-owned.
  const cursorRef = useRef<{ nextCursor: string | null; hasMore: boolean }>({
    nextCursor: null,
    hasMore: true,
  });
  const loadingMoreRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const hiddenIdsRef = useRef<Set<string>>(new Set()); // hidden this session; in-flight responses must not resurrect them
  const itemsRef = useRef<StatusItem[]>([]);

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
  const [menuAnchor, setMenuAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const menuButtonRefs = useRef<Map<string, MenuAnchorNode>>(new Map());

  // --- Personalized-feed impression tracking (mirrors StatusPanel) -------
  const impressionSeenRef = useRef<Set<string>>(new Set());
  const impressionBatchRef = useRef<string[]>([]);
  const impressionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const impressionUserIdRef = useRef(currentUserId);
  // Sponsored events tracked separately from organic impressions,
  // deduped per session (mirrors StatusPanel).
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

  const flushFeedImpressions = useCallback(async () => {
    if (impressionTimerRef.current) {
      clearTimeout(impressionTimerRef.current);
      impressionTimerRef.current = null;
    }
    const batch = impressionBatchRef.current.splice(0);
    if (batch.length === 0) return;
    const userId = impressionUserIdRef.current;
    try {
      await sendFeedImpressions(batch);
      if (userId) void removePendingFeedImpressions(userId, batch);
    } catch {
      if (userId) void enqueuePendingFeedImpressions(userId, batch);
    }
  }, []);

  const recordFeedImpressions = useCallback(
    (postIds: string[]) => {
      const userId = impressionUserIdRef.current;
      if (!userId) return;
      const seen = impressionSeenRef.current;
      const fresh = postIds.filter((id) => id && !seen.has(id));
      if (fresh.length === 0) return;
      for (const id of fresh) seen.add(id);
      impressionBatchRef.current.push(...fresh);
      setMemoryCachedJson(
        `feed_impressions_seen:${userId}`,
        Array.from(seen).slice(-500),
      );
      if (impressionBatchRef.current.length >= 20) {
        void flushFeedImpressions();
        return;
      }
      if (!impressionTimerRef.current) {
        impressionTimerRef.current = setTimeout(() => {
          impressionTimerRef.current = null;
          void flushFeedImpressions();
        }, 3000);
      }
    },
    [flushFeedImpressions],
  );

  // Restore session impression dedupe from RAM and retry queued offline
  // impressions in the background (shared with StatusPanel).
  useEffect(() => {
    if (!currentUserId) return;
    impressionUserIdRef.current = currentUserId;
    const priorSeen = getMemoryCachedJson<string[]>(
      `feed_impressions_seen:${currentUserId}`,
    );
    if (priorSeen && priorSeen.length > 0) {
      impressionSeenRef.current = new Set(priorSeen);
    }
    let active = true;
    void loadPendingFeedImpressions(currentUserId).then(async (pending) => {
      if (!active || pending.length === 0) return;
      try {
        await sendFeedImpressions(pending);
        if (active) void removePendingFeedImpressions(currentUserId, pending);
      } catch {
        // Still offline/unreachable: keep the queue for the next pass.
      }
    });
    return () => {
      active = false;
    };
  }, [currentUserId]);

  // Best-effort flush of the in-memory batch when the panel unmounts.
  useEffect(() => {
    return () => {
      void flushFeedImpressions();
    };
  }, [flushFeedImpressions]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      setIsAppActive(next === "active");
    });
    return () => sub.remove();
  }, []);

  const applyPage = useCallback(
    (res: PersonalizedFeedPage, mode: "initial" | "more") => {
      cursorRef.current = {
        nextCursor: res.nextCursor,
        hasMore: res.hasMore,
      };
      if (mode === "initial") seenIdsRef.current = new Set();
      const additions: StatusItem[] = [];
      for (const candidate of res.items) {
        // Backend filters to videos; keep a defensive check so a stale
        // deployment that ignores `type` can never render an image reel.
        if (candidate.type !== "video" || !candidate.videoUrl) continue;
        if (seenIdsRef.current.has(candidate.id)) continue;
        if (hiddenIdsRef.current.has(candidate.id)) continue;
        seenIdsRef.current.add(candidate.id);
        additions.push(candidate);
      }
      setItems((prev) =>
        mode === "initial" ? additions : [...prev, ...additions],
      );
      if (mode === "initial") setActiveIndex(0);
      setError(null);
    },
    [],
  );

  const fetchFeedPage = useCallback(
    (cursor: string | null) =>
      runDeduped(`reels:feed:${cursor ?? "first"}:${PAGE_LIMIT}`, () =>
        getPersonalizedFeed({
          cursor: cursor ?? undefined,
          limit: PAGE_LIMIT,
          type: "video",
        }),
      ),
    [],
  );

  const loadPage = useCallback(
    async (mode: "initial" | "more") => {
      if (mode === "more") {
        if (loadingMoreRef.current || !cursorRef.current.hasMore) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      }
      try {
        const res = await fetchFeedPage(
          mode === "initial" ? null : cursorRef.current.nextCursor,
        );
        applyPage(res, mode);
      } catch {
        if (mode === "initial") setError("Couldn't load reels");
      } finally {
        if (mode === "more") {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
        setLoading(false);
      }
    },
    [applyPage, fetchFeedPage],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchFeedPage(null);
        if (cancelled) return;
        applyPage(res, "initial");
      } catch {
        if (!cancelled) setError("Couldn't load reels");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyPage, fetchFeedPage]);

  const handleEndReached = useCallback(() => {
    if (!cursorRef.current.hasMore) return;
    void loadPage("more");
  }, [loadPage]);

  const handleViewableItemsChanged = useCallback(
    ({
      changed,
    }: {
      viewableItems: ViewTokenLike[];
      changed: ViewTokenLike[];
    }) => {
      const visible = changed.find((entry) => entry.isViewable);
      if (visible && typeof visible.index === "number") {
        setActiveIndex(visible.index);
        const item = itemsRef.current[visible.index];
        if (item) {
          if (item.feedSource === "sponsored") {
            recordAdImpressionOnce(item);
          } else {
            recordFeedImpressions([item.id]);
          }
        }
      }
    },
    [recordAdImpressionOnce, recordFeedImpressions],
  );

  // Dismisses a recommended reel: optimistic removal, then
  // POST /feed/:postId/hide, rolling back to the original index on
  // failure. Recommended only — mirrors StatusPanel.handleHideFeedPost.
  const handleHideFeedPost = useCallback((post: StatusItem) => {
    if (post.feedSource !== "recommended") return;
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

  // Same confirmation + copy as StatusPanel.confirmDelete.
  const confirmDelete = useCallback(
    (item: StatusItem) => {
      closeMenu();
      Alert.alert(
        "Delete status?",
        "This status will be removed for everyone.",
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

  // No comments API exists in the app/backend, so Comment reuses the
  // existing per-post flow: opening a DM with the video's author.
  const handleComment = useCallback(
    (item: StatusItem) => {
      if (item.userId && item.userId !== currentUserId) {
        onOpenChatWithUser(item.userId);
      }
    },
    [currentUserId, onOpenChatWithUser],
  );

  const handleShare = useCallback((item: StatusItem) => {
    setShareTarget(item);
  }, []);

  const handleToggleMute = useCallback(() => {
    setVideoMuted((prev) => !prev);
  }, []);

  // Poor-network adaptation without a connectivity dependency: if the
  // currently playing reel stalls repeatedly (mid-playback buffering),
  // pause next-video preloading so background buffering cannot compete
  // with playback; resume automatically after PRELOAD_PAUSE_MS. Stalls
  // from non-active reels (e.g. a player unmounting mid-swipe) are
  // ignored, as is initial-load buffering (never reported as a stall).
  const handlePlaybackStall = useCallback(
    (itemId: string) => {
      if (itemsRef.current[activeIndex]?.id !== itemId) return;
      const now = Date.now();
      stallTimestampsRef.current = [
        ...stallTimestampsRef.current.filter((t) => now - t < STALL_WINDOW_MS),
        now,
      ];
      if (stallTimestampsRef.current.length < STALL_THRESHOLD) return;
      stallTimestampsRef.current = [];
      setIsPreloadPaused(true);
      if (preloadResumeTimerRef.current) {
        clearTimeout(preloadResumeTimerRef.current);
      }
      preloadResumeTimerRef.current = setTimeout(() => {
        preloadResumeTimerRef.current = null;
        setIsPreloadPaused(false);
      }, PRELOAD_PAUSE_MS);
    },
    [activeIndex],
  );

  useEffect(
    () => () => {
      if (preloadResumeTimerRef.current) {
        clearTimeout(preloadResumeTimerRef.current);
        preloadResumeTimerRef.current = null;
      }
    },
    [],
  );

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
        isActive={isPaneActive && isAppActive && index === activeIndex}
        // Strict slot budget: at most two live players — the current
        // reel and the next one (paused, ≤10s forward buffer). The
        // previous reel's player unmounts here once the swipe settles
        // (releasing its native buffers), and the third/distant reel
        // never preloads: it shows the loading placeholder until it
        // becomes current/next. No slots at all while the pane is
        // hidden, and next-slot preloading pauses on poor networks.
        shouldMountPlayer={
          isPaneActive &&
          (index === activeIndex ||
            (index === activeIndex + 1 && !isPreloadPaused))
        }
        showSuggested={
          item.feedSource === "recommended" && item.userId !== currentUserId
        }
        showSponsored={item.feedSource === "sponsored"}
        onToggleLike={handleToggleLike}
        onComment={handleComment}
        onShare={handleShare}
        onAuthorPress={handleAuthorPress}
        onHidePost={handleHideFeedPost}
        onOpenMenu={openMenu}
        onToggleMute={handleToggleMute}
        muted={videoMuted}
        onPlaybackStall={handlePlaybackStall}
        registerMenuButton={registerMenuButton}
      />
    ),
    [
      itemHeight,
      isPaneActive,
      isAppActive,
      activeIndex,
      isPreloadPaused,
      currentUserId,
      handleToggleLike,
      handleComment,
      handleShare,
      handleToggleMute,
      handlePlaybackStall,
      handleAuthorPress,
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

  const listFooter = loadingMore ? (
    <View style={styles.footerLoading}>
      <ActivityIndicator color={Brand.colors.primary} />
    </View>
  ) : undefined;

  // Anchor the options menu to the 3-dot button that opened it, clamped
  // inside the window (same math as StatusPanel).
  const menuIsOwn = menuTarget !== null && menuTarget.userId === currentUserId;
  const menuHeight = (menuIsOwn ? 1 : 2) * MENU_ITEM_HEIGHT;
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

  return (
    <View
      style={[styles.container, { backgroundColor: "#000000" }]}
      onLayout={(event) => setPaneHeight(event.nativeEvent.layout.height)}
    >
      {loading && items.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: "#FFFFFF" }]}>{error}</Text>
          <Pressable
            onPress={() => void loadPage("initial")}
            style={[styles.retryButton, { borderColor: theme.border }]}
          >
            <Text style={[styles.retryText, { color: "#FFFFFF" }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={reelKeyExtractor}
          renderItem={renderReelItem}
          getItemLayout={getItemLayout}
          pagingEnabled
          snapToInterval={itemHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          initialNumToRender={2}
          windowSize={2}
          maxToRenderPerBatch={2}
          removeClippedSubviews={Platform.OS === "android"}
          onViewableItemsChanged={handleViewableItemsChanged}
          viewabilityConfig={VIEWABILITY_CONFIG}
          onScroll={reelsScrollHandler}
          scrollEventThrottle={16}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.6}
          ListFooterComponent={listFooter}
          ListEmptyComponent={
            <View style={styles.centeredFill}>
              <Text style={[styles.emptyTitle, { color: "#FFFFFF" }]}>
                No videos yet
              </Text>
              <Text style={[styles.emptySub, { color: "#CBD5E1" }]}>
                Videos posted on QMeet will appear here.
              </Text>
            </View>
          }
        />
      )}

      {/* 3-dot options: owner → Delete; others → Report / Hide User */}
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
              menuIsOwn ? (
                <Pressable
                  onPress={() => confirmDelete(menuTarget)}
                  style={styles.menuItem}
                >
                  <Text style={[styles.menuItemDanger, { color: theme.error }]}>
                    Delete
                  </Text>
                </Pressable>
              ) : (
                <>
                  <Pressable
                    onPress={() => handleReportReel(menuTarget)}
                    style={styles.menuItem}
                  >
                    <Text style={[styles.menuItemText, { color: theme.text }]}>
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
              )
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
    lineHeight: 17,
    marginTop: 8,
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
    backgroundColor: "rgba(0,0,0,0.35)",
    borderRadius: 999,
    minHeight: 48,
    minWidth: 48,
    padding: 10,
  },
  actionButtonPressed: { transform: [{ scale: 0.88 }] },
  actionCount: {
    ...textShadow,
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 2,
  },
  footerLoading: { paddingVertical: 16 },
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
  menuItemText: {
    fontSize: 15,
    fontWeight: "600",
  },
  menuItemDanger: {
    fontSize: 15,
    fontWeight: "600",
  },
});
