import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, AppState, type FlatList } from "react-native";

import { voiceCommentAudioCoordinator } from "@/services/chat/audio-lifecycle";

import {
  statusAudioKey,
  statusImageKey,
  statusVideoKey,
  statusVideoThumbKey,
} from "@/components/home/StatusMedia";
import { usePostFriendships } from "@/hooks/use-post-friendships";
import { recordAdClick, recordAdImpression } from "@/services/api/ads.api";
import {
  appendFeedItems,
  FeedSessionController,
  FeedTabState,
  getFeedInitKey,
  replaceFeedItems,
} from "@/services/api/feed-session";
import {
  createFeedRefreshSeed,
  getPersonalizedFeed,
  hideFeedPost,
  submitFeedFeedback,
  type FeedFeedbackType,
  type FeedTabFilter,
} from "@/services/api/feed.api";
import {
  emitStatusRepostState,
  subscribeStatusRepostState,
} from "@/services/api/status-repost-events";
import {
  emitStatusSaveState,
  subscribeStatusSaveState,
} from "@/services/api/status-save-events";
import {
  getPublicStatuses,
  getStatusById,
} from "@/services/api/statuses.api";
import {
  logMediaRequestDiag,
  subscribeStatusMediaRefreshed,
  type RefreshedStatusMedia,
} from "@/services/media/status-media-urls";
import {
  getCachedMediaUri,
  getMemoryCachedFeed,
  getMemoryCachedProfile,
  getStatusEditEpoch,
  isNetworkError,
  loadCachedFeed,
  loadCachedProfile,
  reconcileStatusEdits,
  runDeduped,
  saveCachedFeed,
  saveCachedProfile,
  setCachedMediaInUse,
  subscribeProfileUpdates,
  subscribeStatusEdits,
} from "@/services/cache/offline-cache";
import {
  getProfilePostCountVersion,
  setProfilePostCount,
} from "@/services/cache/profile-post-count";
import {
  appendProfilePostsPage,
  getProfilePostsCache,
  setProfilePostsFirstPage,
  subscribeProfilePostsCache,
  updateProfilePostsCacheItems,
} from "@/services/cache/profile-posts-cache";
import {
  fetchBlueskyWhatsHotFeed,
  isBlueskyFeedEnabled,
} from "@/services/bluesky/bluesky-feed";
import { useConnectivity } from "@/services/network/connectivity";
import { getSocket, SOCKET_EVENTS } from "@/services/socket";
import {
  baseApi,
  useGetMyProfileQuery,
  useQuoteRepostStatusMutation,
  useRepostStatusMutation,
  useSaveStatusMutation,
  useToggleStatusReactionMutation,
  useUndoRepostStatusMutation,
  useUnsaveStatusMutation,
} from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";
import type { StatusItem, UserProfile } from "@/types/chat";

const FEED_PAGE_SIZE = 20;

export interface UseStatusFeedOptions {
  currentUserId: string;
  authorFilterUserIds?: string[];
  savedMode?: boolean;
  repostsMode?: boolean;
  repostsUserId?: string;
  feedFilter?: FeedTabFilter;
  refreshKey?: number;
  reselectKey?: number;
  isOfflineProp?: boolean;
  isPaneActive?: boolean;
  focusStatus?: { id: string; nonce: string; commentId?: string } | null;
  onFocusComments?: (target: {
    postId: string;
    postAuthorId?: string;
    focusCommentId?: string | null;
  }) => void;
  onAuthorTotalCount?: (total: number) => void;
}

/**
 * Coordinates Status feed fetching, session-scoped pagination, offline cache
 * hydration, optimistic reaction queuing, viewability media caching, and
 * cross-screen live edits/friendship state.
 */
const EMPTY_FEED_ITEMS: StatusItem[] = [];

export function useStatusFeed({
  currentUserId,
  authorFilterUserIds,
  savedMode = false,
  repostsMode = false,
  repostsUserId,
  feedFilter = "discover",
  refreshKey,
  reselectKey,
  isOfflineProp,
  isPaneActive = true,
  focusStatus,
  onFocusComments,
  onAuthorTotalCount,
}: UseStatusFeedOptions) {
  const onAuthorTotalCountRef = useRef(onAuthorTotalCount);
  useEffect(() => {
    onAuthorTotalCountRef.current = onAuthorTotalCount;
  }, [onAuthorTotalCount]);

  const authorFilterKey = (authorFilterUserIds ?? [])
    .filter((id) => typeof id === "string" && id.length > 0)
    .join(",");
  const authorFilterIds = useMemo(
    () => authorFilterKey.split(",").filter(Boolean),
    [authorFilterKey],
  );
  const isAuthorFilterMode = authorFilterKey.length > 0;
  const singleAuthorId =
    authorFilterIds.length === 1 ? authorFilterIds[0] : null;

  const [initialAuthorCache] = useState(() =>
    singleAuthorId ? getProfilePostsCache(singleAuthorId) : null,
  );
  const hasInitialAuthorCache = Boolean(
    initialAuthorCache?.hasLoadedFirstPage,
  );

  const feedListRef = useRef<FlatList<StatusItem>>(null);
  const authorPagesRef = useRef<
    Record<string, { page: number; totalPages: number }>
  >(
    singleAuthorId && initialAuthorCache?.hasLoadedFirstPage
      ? {
          [singleAuthorId]: {
            page: initialAuthorCache.page,
            totalPages: initialAuthorCache.totalPages,
          },
        }
      : {},
  );

  const isMainHomeFeed = !isAuthorFilterMode && !savedMode && !repostsMode;
  const [initialFeedPreview] = useState(() =>
    isMainHomeFeed ? getMemoryCachedFeed(currentUserId, feedFilter) : null,
  );
  const [items, setItems] = useState<StatusItem[]>(() =>
    hasInitialAuthorCache && initialAuthorCache
      ? reconcileStatusEdits(initialAuthorCache.items)
      : (initialFeedPreview?.items ?? []),
  );
  const [nextCursor, setNextCursor] = useState<string | null>(
    initialFeedPreview?.nextCursor ?? null,
  );
  const [hasMore, setHasMore] = useState(initialFeedPreview?.hasMore ?? false);
  const [loading, setLoading] = useState(() =>
    hasInitialAuthorCache ? false : true,
  );
  const loadingRef = useRef(loading);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ownOffline, setOwnOffline] = useState(false);
  const [prevAuthorFilterKey, setPrevAuthorFilterKey] =
    useState(authorFilterKey);
  const [prevRepostsUserId, setPrevRepostsUserId] = useState(repostsUserId);
  const [prevCurrentUserId, setPrevCurrentUserId] = useState(currentUserId);

  if (prevAuthorFilterKey !== authorFilterKey) {
    setPrevAuthorFilterKey(authorFilterKey);
    if (singleAuthorId) {
      const nextCache = getProfilePostsCache(singleAuthorId);
      if (nextCache?.hasLoadedFirstPage) {
        setItems(reconcileStatusEdits(nextCache.items));
        setLoading(false);
        setError(null);
        setOwnOffline(false);
      } else {
        setItems([]);
        setLoading(true);
        setError(null);
      }
    }
  }

  if (repostsMode && prevRepostsUserId !== repostsUserId) {
    setPrevRepostsUserId(repostsUserId);
    setItems([]);
    setLoading(true);
    setError(null);
    setOwnOffline(false);
  }

  const [ownProfile, setOwnProfile] = useState<UserProfile | null>(() =>
    currentUserId ? getMemoryCachedProfile(currentUserId) : null,
  );
  const { data: myProfileData } = useGetMyProfileQuery(undefined, {
    skip: !currentUserId,
  });
  const dispatch = useAppDispatch();
  const [toggleStatusReactionMutation] = useToggleStatusReactionMutation();
  const [saveStatusMutation] = useSaveStatusMutation();
  const [unsaveStatusMutation] = useUnsaveStatusMutation();
  const [repostStatusMutation] = useRepostStatusMutation();
  const [quoteRepostStatusMutation] = useQuoteRepostStatusMutation();
  const [undoRepostStatusMutation] = useUndoRepostStatusMutation();
  const savedPagesRef = useRef({ page: 1, totalPages: 1 });
  const repostsPagesRef = useRef({ page: 1, totalPages: 1 });
  const saveInFlightRef = useRef(new Set<string>());
  const repostInFlightRef = useRef(new Set<string>());

  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [activeAudioId, setActiveAudioId] = useState<string | null>(null);
  const [videoAspectRatios, setVideoAspectRatios] = useState<
    Record<string, number>
  >({});
  const [videoMuted, setVideoMuted] = useState(false);
  const [isAppActive, setIsAppActive] = useState(
    AppState.currentState === "active",
  );
  const { isOffline: globalOffline } = useConnectivity();
  const [localMedia, setLocalMedia] = useState<Record<string, string>>({});
  const [mediaChecked, setMediaChecked] = useState<Record<string, boolean>>({});

  if (isMainHomeFeed && prevCurrentUserId !== currentUserId) {
    setPrevCurrentUserId(currentUserId);
    const nextPreview = getMemoryCachedFeed(currentUserId, feedFilter);
    setItems(
      nextPreview?.items ? reconcileStatusEdits(nextPreview.items) : [],
    );
    setNextCursor(nextPreview?.nextCursor ?? null);
    setHasMore(nextPreview?.hasMore ?? false);
    setLoading(!nextPreview?.items?.length);
    setError(null);
    setOwnOffline(false);
    setLocalMedia({});
    setMediaChecked({});
  }

  const authorIds = useMemo(() => items.map((item) => item.userId), [items]);
  const {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress: handlePostFriendshipPress,
    requestUnmutual,
  } = usePostFriendships({
    currentUserId,
    authorIds,
    isActive: isPaneActive && isAppActive,
  });
  const effectiveOffline = (ownOffline && globalOffline) || Boolean(isOfflineProp);

  useEffect(() => {
    if (!currentUserId) return;
    let active = true;
    void loadCachedProfile(currentUserId).then((cached) => {
      if (active && cached) setOwnProfile(cached);
    });
    const unsub = subscribeProfileUpdates(currentUserId, (updated) => {
      if (active) setOwnProfile(updated);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!myProfileData || !currentUserId) return;
    if (myProfileData.id !== currentUserId) return;
    void saveCachedProfile(currentUserId, myProfileData, {
      authoritative: false,
    });
    setTimeout(() => setOwnProfile(myProfileData), 0);
  }, [myProfileData, currentUserId]);

  const [feedTabs] = useState(
    () => new FeedTabState<StatusItem>(feedFilter),
  );
  const feedSessionRef = useRef<FeedSessionController>(
    feedTabs.getActiveSession(),
  );
  const [committedFeedTab, setCommittedFeedTab] =
    useState<FeedTabFilter>(feedFilter);
  const [cachedTabItems, setCachedTabItems] = useState<
    Partial<Record<FeedTabFilter, { items: StatusItem[]; loaded: boolean }>>
  >({});
  const itemsRef = useRef<StatusItem[]>(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const isMountedRef = useRef(true);
  const activeVideoIdRef = useRef<string | null>(null);
  const activeVideoKeyRef = useRef<string | null>(null);
  const activeAudioIdRef = useRef<string | null>(null);
  const mountedVideoIdsRef = useRef<ReadonlySet<string>>(new Set());
  const pendingLocalMediaRef = useRef<Record<string, string>>({});
  const checkedMediaKeysRef = useRef<Set<string>>(new Set());
  const isPaneActiveRef = useRef(Boolean(isPaneActive));
  const isAppActiveRef = useRef(isAppActive);

  const likeSeqRef = useRef<Map<string, number>>(new Map());
  const likePendingRef = useRef<Map<string, number>>(new Map());
  const likeChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const likeOptimisticRef = useRef<
    Map<string, { reacted: boolean; count: number }>
  >(new Map());
  const likeBaseRef = useRef<Map<string, { reacted: boolean; count: number }>>(
    new Map(),
  );

  const hiddenFeedIdsRef = useRef<Set<string>>(new Set());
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
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const active = Boolean(isPaneActive);
    isPaneActiveRef.current = active;
  }, [isPaneActive]);

  useEffect(() => {
    isAppActiveRef.current = isAppActive;
  }, [isAppActive]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      const nextActive = state === "active";
      isAppActiveRef.current = nextActive;
      setIsAppActive(nextActive);
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    return subscribeStatusMediaRefreshed((refreshed: RefreshedStatusMedia) => {
      const patchItem = (post: StatusItem): StatusItem => {
        if (post.id !== refreshed.id) return post;
        const nextImage = refreshed.imageUrl ?? post.imageUrl;
        const nextVideo = refreshed.videoUrl ?? post.videoUrl;
        const nextVideoPreview =
          refreshed.videoPreviewUrl ?? post.videoPreviewUrl;
        const nextAudio = refreshed.audioUrl ?? post.audioUrl;
        if (
          nextImage === post.imageUrl &&
          nextVideo === post.videoUrl &&
          nextVideoPreview === post.videoPreviewUrl &&
          nextAudio === post.audioUrl
        ) {
          return post;
        }
        return {
          ...post,
          imageUrl: nextImage,
          videoUrl: nextVideo,
          videoPreviewUrl: nextVideoPreview,
          audioUrl: nextAudio,
        };
      };
      setItems((prev) => {
        let changed = false;
        const next = prev.map((post) => {
          const patched = patchItem(post);
          if (patched !== post) changed = true;
          return patched;
        });
        return changed ? next : prev;
      });
      if (singleAuthorId) {
        updateProfilePostsCacheItems(singleAuthorId, (prev) => {
          let changed = false;
          const next = prev.map((post) => {
            const patched = patchItem(post);
            if (patched !== post) changed = true;
            return patched;
          });
          return changed ? next : prev;
        });
      }
    });
  }, [singleAuthorId]);

  const paneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushPendingLocalMedia = useCallback((onlyKey?: string) => {
    const pending = pendingLocalMediaRef.current;
    const activeVideoKey = activeVideoKeyRef.current;
    const activeAudioKey = activeAudioIdRef.current
      ? statusAudioKey(activeAudioIdRef.current)
      : null;
    const candidates = onlyKey
      ? onlyKey in pending
        ? [onlyKey]
        : []
      : Object.keys(pending);
    const flushedKeys = candidates.filter((key) => {
      if (key === activeVideoKey || key === activeAudioKey) return false;
      if (key.startsWith("status-video:")) {
        const postId = key.slice("status-video:".length);
        if (mountedVideoIdsRef.current.has(postId)) return false;
      }
      return true;
    });
    if (flushedKeys.length === 0) return;
    const updates: Record<string, string> = {};
    for (const key of flushedKeys) {
      const uri = pending[key];
      if (uri) updates[key] = uri;
      delete pending[key];
    }
    if (Object.keys(updates).length > 0) {
      setLocalMedia((prev) => {
        let next: Record<string, string> | null = null;
        for (const [key, uri] of Object.entries(updates)) {
          if (prev[key] !== uri) {
            if (!next) next = { ...prev };
            next[key] = uri;
          }
        }
        return next ?? prev;
      });
    }
  }, []);

  const syncMountedVideoIds = useCallback((ids: ReadonlySet<string>) => {
    mountedVideoIdsRef.current = ids;
  }, []);

  const flushPendingLocalVideo = useCallback(
    (postId: string) => {
      if (
        activeVideoIdRef.current === postId &&
        isPaneActiveRef.current &&
        isAppActiveRef.current
      ) {
        return;
      }
      flushPendingLocalMedia(statusVideoKey(postId));
    },
    [flushPendingLocalMedia],
  );

  useEffect(() => {
    if (paneTimerRef.current) {
      clearTimeout(paneTimerRef.current);
      paneTimerRef.current = null;
    }
    if (!isPaneActive) {
      paneTimerRef.current = setTimeout(() => {
        paneTimerRef.current = null;
        if (activeVideoKeyRef.current) {
          setCachedMediaInUse(activeVideoKeyRef.current, false);
          activeVideoKeyRef.current = null;
        }
        setActiveVideoId(null);
        activeVideoIdRef.current = null;
        setActiveAudioId(null);
        activeAudioIdRef.current = null;
        flushPendingLocalMedia();
      }, 0);
    }
    return () => {
      if (paneTimerRef.current) {
        clearTimeout(paneTimerRef.current);
        paneTimerRef.current = null;
      }
    };
  }, [flushPendingLocalMedia, isPaneActive]);

  useEffect(() => {
    return voiceCommentAudioCoordinator.subscribeRecordingLock((locked) => {
      if (!locked) return;
      if (activeVideoKeyRef.current) {
        setCachedMediaInUse(activeVideoKeyRef.current, false);
        activeVideoKeyRef.current = null;
      }
      activeVideoIdRef.current = null;
      setActiveVideoId(null);
      activeAudioIdRef.current = null;
      setActiveAudioId(null);
      flushPendingLocalMedia();
    });
  }, [flushPendingLocalMedia]);

  const hasUserScrolledCachedFeedRef = useRef(false);
  const blueskyCursorRef = useRef<string | null>(null);
  const blueskyHasMoreRef = useRef(false);
  const nextCursorRef = useRef<string | null>(nextCursor);
  const hasMoreRef = useRef<boolean>(hasMore);
  const errorRef = useRef<string | null>(error);
  const ownOfflineRef = useRef<boolean>(ownOffline);
  useEffect(() => {
    nextCursorRef.current = nextCursor;
    hasMoreRef.current = hasMore;
    errorRef.current = error;
    ownOfflineRef.current = ownOffline;
  }, [nextCursor, hasMore, error, ownOffline]);

  useEffect(() => {
    if (!isMainHomeFeed) return;
    const prevTab = feedTabs.getActiveTab();
    if (prevTab === feedFilter) return;

    const prevInitKey = feedTabs.getLoadedInitKey(prevTab);
    const prevLoaded =
      prevInitKey === getFeedInitKey(currentUserId, prevTab, refreshKey);
    feedTabs.saveSnapshot(prevTab, {
      items: itemsRef.current,
      nextCursor: nextCursorRef.current,
      hasMore: hasMoreRef.current,
      error: errorRef.current,
      ownOffline: ownOfflineRef.current,
      loaded: prevLoaded,
      initKey: prevInitKey,
      blueskyCursor: blueskyCursorRef.current,
      blueskyHasMore: blueskyHasMoreRef.current,
    });
    setCachedTabItems((prev) => ({
      ...prev,
      [prevTab]: {
        items: reconcileStatusEdits(itemsRef.current),
        loaded: prevLoaded,
      },
    }));

    const activation = feedTabs.activateTab(feedFilter);
    feedSessionRef.current = activation.session;
    setLoadingMore(false);

    const nextSnap = activation.restored;
    if (nextSnap) {
      setItems(reconcileStatusEdits(nextSnap.items));
      setNextCursor(nextSnap.nextCursor);
      setHasMore(nextSnap.hasMore);
      setError(nextSnap.error);
      setOwnOffline(nextSnap.ownOffline);
      setLoading(!nextSnap.loaded);
      setRefreshing(false);
      blueskyCursorRef.current = nextSnap.blueskyCursor;
      blueskyHasMoreRef.current = nextSnap.blueskyHasMore;
    } else {
      setItems([]);
      setNextCursor(null);
      setHasMore(false);
      setError(null);
      setOwnOffline(false);
      setLoading(true);
      setRefreshing(false);
      blueskyCursorRef.current = null;
      blueskyHasMoreRef.current = false;
    }
    setCommittedFeedTab(feedFilter);
  }, [currentUserId, feedFilter, feedTabs, isMainHomeFeed, refreshKey]);

  const handleViewableItemsChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: {
        isViewable: boolean;
        item: StatusItem;
        index?: number | null;
      }[];
    }) => {
      const firstViewableVideo = viewableItems.find(
        (v) =>
          v.isViewable &&
          v.item?.type === "video" &&
          Boolean(v.item.videoUrl),
      );
      if (
        isMainHomeFeed &&
        feedTabs.getLoadedInitKey(feedFilter) !==
          getFeedInitKey(currentUserId, feedFilter, refreshKey) &&
        viewableItems.some((v) => v.isViewable && (v.index ?? 0) >= 2)
      ) {
        hasUserScrolledCachedFeedRef.current = true;
      }
      const firstViewable = viewableItems.find((v) => v.isViewable);
      const topItem = firstViewable?.item as StatusItem | undefined;
      const topVideoItem = firstViewableVideo?.item as StatusItem | undefined;
      const nextActiveId = voiceCommentAudioCoordinator.isRecordingLocked()
        ? null
        : topVideoItem?.id ?? null;
      activeVideoIdRef.current = nextActiveId;
      if (!isMainHomeFeed) {
        setActiveVideoId((prev) => (prev === nextActiveId ? prev : nextActiveId));
      }

      if (activeAudioIdRef.current) {
        const audioStillViewable = viewableItems.some(
          (v) => v.isViewable && v.item?.id === activeAudioIdRef.current,
        );
        if (!audioStillViewable) {
          activeAudioIdRef.current = null;
          setActiveAudioId(null);
        }
      }

      const nextVideoKey = nextActiveId ? statusVideoKey(nextActiveId) : null;
      if (activeVideoKeyRef.current !== nextVideoKey) {
        if (activeVideoKeyRef.current) {
          setCachedMediaInUse(activeVideoKeyRef.current, false);
        }
        if (nextVideoKey) {
          setCachedMediaInUse(nextVideoKey, true);
        }
        activeVideoKeyRef.current = nextVideoKey;
      }

      flushPendingLocalMedia();

      if (topItem?.type === "video" && topItem.videoUrl) {
        const key = statusVideoKey(topItem.id);
        // Reuse already-cached local video if available; never pre-download
        // full remote videos while expo-video is streaming them.
        void getCachedMediaUri(key).then((uri) => {
          if (!uri || !isMountedRef.current) return;
          if (
            activeVideoIdRef.current === topItem.id ||
            activeVideoKeyRef.current === key ||
            mountedVideoIdsRef.current.has(topItem.id)
          ) {
            pendingLocalMediaRef.current[key] = uri;
            return;
          }
          delete pendingLocalMediaRef.current[key];
          setLocalMedia((prev) =>
            prev[key] === uri ? prev : { ...prev, [key]: uri },
          );
        });
      }

      for (const entry of viewableItems) {
        if (!entry.isViewable) continue;
        const viewedItem = entry.item as StatusItem | undefined;
        if (viewedItem?.feedSource === "sponsored") {
          recordAdImpressionOnce(viewedItem);
        }
      }
    },
    [currentUserId, feedFilter, feedTabs, flushPendingLocalMedia, isMainHomeFeed, recordAdImpressionOnce, refreshKey],
  );

  const dedupeStatuses = useCallback((list: StatusItem[]): StatusItem[] => {
    const seen = new Set<string>();
    return list.filter((s) => {
      if (!s?.id || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, []);

  const withoutHiddenFeedPosts = useCallback(
    (list: StatusItem[]): StatusItem[] => {
      if (hiddenFeedIdsRef.current.size === 0) return list;
      return list.filter((s) => !hiddenFeedIdsRef.current.has(s.id));
    },
    [],
  );

  const fetchAuthorPosts = useCallback(
    async (
      userIds: string[],
      pageForUser: (userId: string) => number,
    ): Promise<
      {
        userId: string;
        page: number;
        totalPages: number;
        total: number;
        items: StatusItem[];
      }[]
    > => {
      const countVersionAtStart =
        userIds.length === 1 ? getProfilePostCountVersion(userIds[0]) : undefined;
      const settled = await Promise.allSettled(
        userIds.map((userId) => {
          const page = pageForUser(userId);
          return runDeduped(
            `statuses:author:${userId}:${page}:${FEED_PAGE_SIZE}`,
            () => getPublicStatuses({ userId, page, limit: FEED_PAGE_SIZE }),
          );
        }),
      );
      const results: {
        userId: string;
        page: number;
        totalPages: number;
        total: number;
        items: StatusItem[];
      }[] = [];
      let firstError: unknown = null;
      settled.forEach((result, index) => {
        if (result.status === "fulfilled") {
          results.push({
            userId: userIds[index],
            page: result.value.pagination.page,
            totalPages: result.value.pagination.totalPages,
            total: result.value.pagination.total,
            items: result.value.items,
          });
        } else if (!firstError) {
          firstError = result.reason;
        }
      });
      if (results.length === 1 && typeof results[0]?.total === "number") {
        setProfilePostCount(results[0].userId, results[0].total, {
          expectedVersion: countVersionAtStart,
        });
        onAuthorTotalCountRef.current?.(results[0].total);
      }
      if (results.length === 0 && firstError) throw firstError;
      return results;
    },
    [],
  );

  const sortByCreatedDesc = useCallback((list: StatusItem[]): StatusItem[] => {
    return [...list].sort((a, b) => {
      const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return Number.isFinite(diff) ? diff : 0;
    });
  }, []);

  const fetchStatuses = useCallback(
    async (isRefresh = false) => {
      const request = feedTabs.beginRequest(feedFilter);
      const session = request.session;
      const isCurrentRequest = () => feedTabs.isRequestCurrent(request);
      if (!isCurrentRequest()) {
        return;
      }
      if (isRefresh && session.isRefreshing) {
        return;
      }
      if (isRefresh) {
        hasUserScrolledCachedFeedRef.current = false;
      }
      const seq = session.beginFirstPageLoad(isRefresh);
      const canCommit = () =>
        isCurrentRequest() && session.canCommitFirstPage(seq);
      const prevNextCursor = nextCursorRef.current;
      const prevHasMore = hasMoreRef.current;
      const prevBlueskyCursor = blueskyCursorRef.current;
      const prevBlueskyHasMore = blueskyHasMoreRef.current;
      setLoadingMore(false);
      const editEpochAtStart = getStatusEditEpoch();
      if (isRefresh) {
        setRefreshing(true);
        setNextCursor(null);
        setHasMore(false);
      } else {
        setLoading(true);
        if (!isAuthorFilterMode) {
          setNextCursor(null);
          setHasMore(false);
        }
      }
      setError(null);
      try {
        if (savedMode) {
          const res = await dispatch(
            baseApi.endpoints.getSavedStatuses.initiate(
              { page: 1, limit: FEED_PAGE_SIZE },
              { forceRefetch: true },
            ),
          ).unwrap();
          if (!canCommit()) return;
          savedPagesRef.current = {
            page: res.pagination.page,
            totalPages: res.pagination.totalPages,
          };
          setOwnOffline(false);
          setItems(
            reconcileStatusEdits(res.items).map((item) => ({
              ...item,
              savedByMe: true,
            })),
          );
          setHasMore(res.pagination.page < res.pagination.totalPages);
          return;
        }
        if (repostsMode) {
          const res = await dispatch(
            baseApi.endpoints.getRepostedStatuses.initiate(
              { page: 1, limit: FEED_PAGE_SIZE, userId: repostsUserId },
              { forceRefetch: true },
            ),
          ).unwrap();
          if (!canCommit()) return;
          repostsPagesRef.current = {
            page: res.pagination.page,
            totalPages: res.pagination.totalPages,
          };
          setOwnOffline(false);
          setItems(reconcileStatusEdits(res.items));
          setHasMore(res.pagination.page < res.pagination.totalPages);
          return;
        }
        if (isAuthorFilterMode) {
          const userIds = authorFilterKey.split(",").filter(Boolean);
          const results = await fetchAuthorPosts(userIds, () => 1);
          if (!canCommit()) return;
          authorPagesRef.current = Object.fromEntries(
            results.map((r) => [
              r.userId,
              { page: r.page, totalPages: r.totalPages },
            ]),
          );
          setOwnOffline(false);
          const nextItems = replaceFeedItems(
            reconcileStatusEdits(
              sortByCreatedDesc(results.flatMap((r) => r.items)),
              editEpochAtStart,
            ),
            hiddenFeedIdsRef.current,
          );
          if (singleAuthorId && results.length === 1) {
            setProfilePostsFirstPage(singleAuthorId, {
              items: nextItems,
              page: results[0].page,
              totalPages: results[0].totalPages,
              total: results[0].total,
            });
          }
          setItems(nextItems);
          return;
        }
        const refreshSeed = createFeedRefreshSeed();
        const shouldFetchBluesky =
          isMainHomeFeed &&
          feedFilter === "discover" &&
          isBlueskyFeedEnabled();
        if (shouldFetchBluesky) {
          blueskyCursorRef.current = null;
          blueskyHasMoreRef.current = false;
        }
        const [res, bskyRes] = await Promise.all([
          getPersonalizedFeed({
            limit: FEED_PAGE_SIZE,
            filter: feedFilter,
            seed: refreshSeed,
          }),
          shouldFetchBluesky
            ? fetchBlueskyWhatsHotFeed({ cursor: null })
            : Promise.resolve(null),
        ]);
        if (!canCommit()) return;
        setOwnOffline(false);
        for (const item of res.items.slice(0, 4)) {
          const mediaUrl = item.videoUrl ?? item.imageUrl ?? item.audioUrl;
          if (mediaUrl) {
            logMediaRequestDiag({
              component: "useStatusFeed:init",
              url: mediaUrl,
              requestType: "GET",
              reason: "initial_feed_items",
              statusId: item.id,
            });
          }
        }
        const qmeetInitial = replaceFeedItems(
          reconcileStatusEdits(res.items),
          hiddenFeedIdsRef.current,
        );
        const mergedInitial =
          bskyRes && bskyRes.items.length > 0
            ? appendFeedItems(
                qmeetInitial,
                bskyRes.items,
                hiddenFeedIdsRef.current,
              )
            : qmeetInitial;
        setItems(mergedInitial);
        if (isMainHomeFeed) {
          const initKey = getFeedInitKey(
            currentUserId,
            feedFilter,
            refreshKey,
          );
          feedTabs.setLoadedInitKey(feedFilter, initKey);
          if (feedTabs.getInFlightInitKey(feedFilter) === initKey) {
            feedTabs.setInFlightInitKey(feedFilter, null);
          }
        }
        if (bskyRes) {
          blueskyCursorRef.current = bskyRes.cursor;
          blueskyHasMoreRef.current = bskyRes.hasMore;
        }
        session.markCursorBoundToSession(seq);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
      } catch (err) {
        if (!canCommit()) return;
        if (isAuthorFilterMode) {
          if (isNetworkError(err)) setOwnOffline(true);
          if (itemsRef.current.length === 0) setError("Couldn't load posts");
          return;
        }
        if (!savedMode && !repostsMode) {
          setNextCursor(prevNextCursor);
          setHasMore(prevHasMore);
          blueskyCursorRef.current = prevBlueskyCursor;
          blueskyHasMoreRef.current = prevBlueskyHasMore;
          session.markCursorBoundToSession(seq);
        }
        if (isNetworkError(err)) {
          setOwnOffline(true);
        }
        if (itemsRef.current.length === 0) {
          const cached = await loadCachedFeed(currentUserId, feedFilter);
          if (cached && cached.items.length > 0) {
            if (!canCommit()) return;
            session.markCursorBoundToSession(seq);
            setItems(
              replaceFeedItems(
                reconcileStatusEdits(cached.items),
                hiddenFeedIdsRef.current,
              ),
            );
            setNextCursor(cached.nextCursor);
            setHasMore(cached.hasMore);
            setError(null);
            return;
          }
          setError("Couldn't load posts");
        }
      } finally {
        if (session.finishFirstPageLoad(seq) && isCurrentRequest()) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      authorFilterKey,
      currentUserId,
      dispatch,
      feedFilter,
      feedTabs,
      fetchAuthorPosts,
      isAuthorFilterMode,
      isMainHomeFeed,
      refreshKey,
      repostsMode,
      repostsUserId,
      savedMode,
      singleAuthorId,
      sortByCreatedDesc,
    ],
  );

  const authorEffectRefreshKey = singleAuthorId ? 0 : (refreshKey ?? 0);

  const prevReselectKeyRef = useRef(reselectKey ?? 0);
  useEffect(() => {
    const nextKey = reselectKey ?? 0;
    if (nextKey <= 0 || nextKey === prevReselectKeyRef.current) return;
    prevReselectKeyRef.current = nextKey;
    feedListRef.current?.scrollToOffset({ offset: 0, animated: true });
    if (
      feedSessionRef.current.isRefreshing ||
      (loadingRef.current && itemsRef.current.length === 0)
    ) {
      return;
    }
    void fetchStatuses(true);
  }, [reselectKey, fetchStatuses]);

  useEffect(() => {
    if (!isAuthorFilterMode) return;
    let active = true;

    const unsubscribe = singleAuthorId
      ? subscribeProfilePostsCache(singleAuthorId, (entry) => {
          if (!active || !entry) return;
          authorPagesRef.current = {
            [singleAuthorId]: {
              page: entry.page,
              totalPages: entry.totalPages,
            },
          };
          setItems(
            replaceFeedItems(
              reconcileStatusEdits(entry.items),
              hiddenFeedIdsRef.current,
            ),
          );
        })
      : undefined;

    if (singleAuthorId) {
      const cached = getProfilePostsCache(singleAuthorId);
      if (cached?.hasLoadedFirstPage) {
        authorPagesRef.current = {
          [singleAuthorId]: {
            page: cached.page,
            totalPages: cached.totalPages,
          },
        };
        return () => {
          active = false;
          unsubscribe?.();
        };
      }
      authorPagesRef.current = {};
    }

    const seq = feedSessionRef.current.beginFirstPageLoad(false);
    const editEpochAtStart = getStatusEditEpoch();
    const userIds = authorFilterKey.split(",").filter(Boolean);
    void fetchAuthorPosts(userIds, () => 1)
      .then((results) => {
        if (!active || !feedSessionRef.current.canCommitFirstPage(seq)) return;
        authorPagesRef.current = Object.fromEntries(
          results.map((r) => [
            r.userId,
            { page: r.page, totalPages: r.totalPages },
          ]),
        );
        setOwnOffline(false);
        const nextItems = replaceFeedItems(
          reconcileStatusEdits(
            sortByCreatedDesc(results.flatMap((r) => r.items)),
            editEpochAtStart,
          ),
          hiddenFeedIdsRef.current,
        );
        if (singleAuthorId && results.length === 1) {
          setProfilePostsFirstPage(singleAuthorId, {
            items: nextItems,
            page: results[0].page,
            totalPages: results[0].totalPages,
            total: results[0].total,
          });
        }
        setItems(nextItems);
      })
      .catch((err) => {
        if (!active || !feedSessionRef.current.canCommitFirstPage(seq)) return;
        if (isNetworkError(err)) setOwnOffline(true);
        setError("Couldn't load posts");
      })
      .finally(() => {
        if (active && feedSessionRef.current.finishFirstPageLoad(seq)) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [
    authorEffectRefreshKey,
    authorFilterKey,
    fetchAuthorPosts,
    isAuthorFilterMode,
    singleAuthorId,
    sortByCreatedDesc,
  ]);

  useEffect(() => {
    if (!savedMode || !currentUserId) return;
    let active = true;
    const seq = feedSessionRef.current.beginFirstPageLoad(false);
    void Promise.resolve()
      .then(() => {
        if (!active || !feedSessionRef.current.canCommitFirstPage(seq)) return null;
        setLoading(true);
        setError(null);
        return dispatch(
          baseApi.endpoints.getSavedStatuses.initiate(
            { page: 1, limit: FEED_PAGE_SIZE },
            { forceRefetch: true },
          ),
        ).unwrap();
      })
      .then((res) => {
        if (!res || !active || !feedSessionRef.current.canCommitFirstPage(seq)) return;
        savedPagesRef.current = {
          page: res.pagination.page,
          totalPages: res.pagination.totalPages,
        };
        setOwnOffline(false);
        setItems(
          reconcileStatusEdits(res.items).map((item) => ({
            ...item,
            savedByMe: true,
          })),
        );
        setHasMore(res.pagination.page < res.pagination.totalPages);
      })
      .catch((err) => {
        if (!active || !feedSessionRef.current.canCommitFirstPage(seq)) return;
        if (isNetworkError(err)) setOwnOffline(true);
        setError("Couldn't load saved posts");
      })
      .finally(() => {
        if (active && feedSessionRef.current.finishFirstPageLoad(seq)) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [currentUserId, dispatch, refreshKey, savedMode]);

  useEffect(() => {
    if (!repostsMode || !currentUserId) return;
    let active = true;
    const seq = feedSessionRef.current.beginFirstPageLoad(false);
    void Promise.resolve()
      .then(() => {
        if (!active || !feedSessionRef.current.canCommitFirstPage(seq)) return null;
        setLoading(true);
        setError(null);
        return dispatch(
          baseApi.endpoints.getRepostedStatuses.initiate(
            { page: 1, limit: FEED_PAGE_SIZE, userId: repostsUserId },
            { forceRefetch: true },
          ),
        ).unwrap();
      })
      .then((res) => {
        if (!res || !active || !feedSessionRef.current.canCommitFirstPage(seq)) return;
        repostsPagesRef.current = {
          page: res.pagination.page,
          totalPages: res.pagination.totalPages,
        };
        setOwnOffline(false);
        setItems(reconcileStatusEdits(res.items));
        setHasMore(res.pagination.page < res.pagination.totalPages);
      })
      .catch((err) => {
        if (!active || !feedSessionRef.current.canCommitFirstPage(seq)) return;
        if (isNetworkError(err)) setOwnOffline(true);
        setError("Couldn't load reposts");
      })
      .finally(() => {
        if (active && feedSessionRef.current.finishFirstPageLoad(seq)) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [currentUserId, dispatch, refreshKey, repostsMode, repostsUserId]);

  useEffect(() => {
    if (savedMode || repostsMode || isAuthorFilterMode) return;
    const initKey = getFeedInitKey(currentUserId, feedFilter, refreshKey);
    const knownOffline = Boolean(isOfflineProp) || globalOffline;
    const initAction = feedTabs.getInitAction(
      feedFilter,
      initKey,
      knownOffline,
    );
    if (initAction === "skip") {
      return;
    }
    if (initAction === "offline-cache") {
      const timer = setTimeout(() => {
        setOwnOffline(true);
        setLoading(false);
      }, 0);
      return () => clearTimeout(timer);
    }
    let active = true;
    let networkSucceeded = false;
    const session = feedTabs.getSession(feedFilter);
    const seq = session.beginFirstPageLoad(false);
    const initialSeed = createFeedRefreshSeed();
    const shouldFetchBluesky =
      feedFilter === "discover" && isBlueskyFeedEnabled();

    const cachePromise =
      itemsRef.current.length === 0
        ? loadCachedFeed(currentUserId, feedFilter).then((cached) => {
            if (
              !active ||
              networkSucceeded ||
              !session.canCommitFirstPage(seq) ||
              itemsRef.current.length > 0 ||
              !cached ||
              cached.items.length === 0
            ) {
              return cached;
            }
            setItems(
              replaceFeedItems(
                reconcileStatusEdits(cached.items),
                hiddenFeedIdsRef.current,
              ),
            );
            session.markCursorBoundToSession(seq);
            setNextCursor(cached.nextCursor);
            setHasMore(cached.hasMore);
            setError(null);
            setLoading(false);
            return cached;
          })
        : Promise.resolve(null);

    if (knownOffline) {
      void cachePromise.finally(() => {
        if (!active) return;
        setOwnOffline(true);
        if (session.finishFirstPageLoad(seq)) {
          setLoading(false);
        }
        if (itemsRef.current.length === 0) {
          setError("Couldn't load posts");
        }
      });
      return () => {
        active = false;
      };
    }

    feedTabs.setInFlightInitKey(feedFilter, initKey);
    void runDeduped(
      `feed:${currentUserId}:${feedFilter}:init:${refreshKey ?? 0}:${FEED_PAGE_SIZE}`,
      () =>
        Promise.all([
          getPersonalizedFeed({
            limit: FEED_PAGE_SIZE,
            filter: feedFilter,
            seed: initialSeed,
          }),
          shouldFetchBluesky
            ? fetchBlueskyWhatsHotFeed({ cursor: null })
            : Promise.resolve(null),
        ]),
    )
      .then(([res, bskyRes]) => {
        networkSucceeded = true;
        if (feedTabs.getInFlightInitKey(feedFilter) === initKey) {
          feedTabs.setInFlightInitKey(feedFilter, null);
        }
        if (!active || !session.canCommitFirstPage(seq)) return;
        feedTabs.setLoadedInitKey(feedFilter, initKey);
        setOwnOffline(false);
        for (const item of res.items.slice(0, 4)) {
          const mediaUrl = item.videoUrl ?? item.imageUrl ?? item.audioUrl;
          if (mediaUrl) {
            logMediaRequestDiag({
              component: "useStatusFeed:init",
              url: mediaUrl,
              requestType: "GET",
              reason: "initial_feed_items",
              statusId: item.id,
            });
          }
        }
        const reconciled = reconcileStatusEdits(res.items);
        const qmeetInitial = replaceFeedItems(
          reconciled,
          hiddenFeedIdsRef.current,
        );
        const mergedInitial =
          bskyRes && bskyRes.items.length > 0
            ? appendFeedItems(
                qmeetInitial,
                bskyRes.items,
                hiddenFeedIdsRef.current,
              )
            : qmeetInitial;
        if (hasUserScrolledCachedFeedRef.current && itemsRef.current.length > 0) {
          setItems((prev) =>
            appendFeedItems(prev, mergedInitial, hiddenFeedIdsRef.current),
          );
        } else {
          setItems(mergedInitial);
        }
        hasUserScrolledCachedFeedRef.current = false;
        if (feedFilter === "discover") {
          blueskyCursorRef.current = bskyRes?.cursor ?? null;
          blueskyHasMoreRef.current = bskyRes?.hasMore ?? false;
        }
        session.markCursorBoundToSession(seq);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setError(null);
      })
      .catch(async (err) => {
        if (feedTabs.getInFlightInitKey(feedFilter) === initKey) {
          feedTabs.setInFlightInitKey(feedFilter, null);
        }
        if (!active || !session.canCommitFirstPage(seq)) return;
        if (isNetworkError(err)) {
          setOwnOffline(true);
        }
        if (itemsRef.current.length === 0) {
          const cached = await cachePromise.catch(() => null) ??
            (await loadCachedFeed(currentUserId, feedFilter));
          if (!active || !session.canCommitFirstPage(seq)) {
            return;
          }
          if (cached && cached.items.length > 0) {
            setItems(
              replaceFeedItems(
                reconcileStatusEdits(cached.items),
                hiddenFeedIdsRef.current,
              ),
            );
            session.markCursorBoundToSession(seq);
            setNextCursor(cached.nextCursor);
            setHasMore(cached.hasMore);
            setError(null);
            return;
          }
          setError("Couldn't load posts");
        }
      })
      .finally(() => {
        if (active && session.finishFirstPageLoad(seq)) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
      if (
        !networkSucceeded &&
        feedTabs.getInFlightInitKey(feedFilter) === initKey
      ) {
        feedTabs.setInFlightInitKey(feedFilter, null);
      }
    };
  }, [currentUserId, feedFilter, feedTabs, globalOffline, isAuthorFilterMode, isOfflineProp, refreshKey, repostsMode, savedMode]);

  useEffect(() => {
    return subscribeStatusSaveState(({ statusId, savedByMe }) => {
      setItems((prev) => {
        if (savedMode && !savedByMe) {
          const next = prev.filter((item) => item.id !== statusId);
          return next.length === prev.length ? prev : next;
        }
        let changed = false;
        const next = prev.map((item) => {
          if (item.id !== statusId || item.savedByMe === savedByMe) return item;
          changed = true;
          return { ...item, savedByMe };
        });
        return changed ? next : prev;
      });
    });
  }, [savedMode]);

  const isViewingOwnReposts = !repostsUserId || repostsUserId === currentUserId;

  useEffect(() => {
    return subscribeStatusRepostState(({ statusId, repostedByMe, repostCount }) => {
      setItems((prev) => {
        if (repostsMode && isViewingOwnReposts && !repostedByMe) {
          const next = prev.filter((item) => item.id !== statusId);
          return next.length === prev.length ? prev : next;
        }
        let changed = false;
        const next = prev.map((item) => {
          const targetId = item.id;
          if (targetId !== statusId) return item;
          if (item.repostedByMe === repostedByMe && item.repostCount === repostCount) {
            return item;
          }
          changed = true;
          return { ...item, repostedByMe, repostCount };
        });
        return changed ? next : prev;
      });
    });
  }, [isViewingOwnReposts, repostsMode]);

  useEffect(() => {
    const focus = focusStatus;
    if (!focus?.id || isAuthorFilterMode) return;
    let active = true;
    const editEpochAtStart = getStatusEditEpoch();
    void runDeduped(`status:focus:${focus.id}:${focus.nonce}`, () =>
      getStatusById(focus.id),
    )
      .then((post) => {
        if (!active || !post?.id) return;
        const reconciled =
          reconcileStatusEdits([post], editEpochAtStart)[0] ?? post;
        setOwnOffline(false);
        setItems((prev) =>
          dedupeStatuses([reconciled, ...withoutHiddenFeedPosts(prev)]),
        );
        if (focus.commentId) {
          onFocusComments?.({
            postId: post.id,
            postAuthorId: post.userId,
            focusCommentId: focus.commentId,
          });
        }
        requestAnimationFrame(() => {
          feedListRef.current?.scrollToOffset({ offset: 0, animated: false });
        });
      })
      .catch((err) => {
        if (!active) return;
        if (isNetworkError(err)) {
          setOwnOffline(true);
        } else {
          Alert.alert(
            "Post unavailable",
            "This post may have been deleted or is no longer available.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [
    focusStatus,
    isAuthorFilterMode,
    dedupeStatuses,
    withoutHiddenFeedPosts,
    onFocusComments,
  ]);

  useEffect(() => {
    if (!isMainHomeFeed || !currentUserId || items.length === 0) return;
    const qmeetOnly = items.filter((item) => !item.isReadOnly);
    if (qmeetOnly.length === 0) return;
    const timer = setTimeout(() => {
      void saveCachedFeed(
        currentUserId,
        qmeetOnly,
        nextCursor,
        hasMore,
        feedFilter,
      );
    }, 400);
    return () => clearTimeout(timer);
  }, [currentUserId, feedFilter, hasMore, isMainHomeFeed, items, nextCursor]);

  useEffect(() => {
    if (items.length === 0) return;
    const uncheckedKeys: string[] = [];
    for (const item of items) {
      if (item.isReadOnly) continue;
      const keysForItem: string[] = [];
      if (item.type === "video" && item.videoUrl) {
        keysForItem.push(statusVideoKey(item.id));
        if (!item.imageUrl) {
          keysForItem.push(statusVideoThumbKey(item.id));
        }
      } else if (item.type === "audio" && item.audioUrl) {
        keysForItem.push(statusAudioKey(item.id));
      } else if (item.type === "image" && item.imageUrl) {
        keysForItem.push(statusImageKey(item.id));
      }
      for (const key of keysForItem) {
        if (checkedMediaKeysRef.current.has(key)) continue;
        checkedMediaKeysRef.current.add(key);
        uncheckedKeys.push(key);
      }
    }
    if (uncheckedKeys.length === 0) return;
    void Promise.all(
      uncheckedKeys.map(async (key) => ({
        key,
        uri: await getCachedMediaUri(key),
      })),
    ).then((results) => {
      if (!isMountedRef.current) return;
      setMediaChecked((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const { key } of results) {
          if (!next[key]) {
            next[key] = true;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      const activeVideoKey = activeVideoKeyRef.current;
      const activeAudioKey = activeAudioIdRef.current
        ? statusAudioKey(activeAudioIdRef.current)
        : null;
      const readyUpdates: Record<string, string> = {};
      for (const { key, uri } of results) {
        if (!uri) continue;
        const isMountedVideo =
          key.startsWith("status-video:") &&
          mountedVideoIdsRef.current.has(key.slice("status-video:".length));
        if (key === activeVideoKey || key === activeAudioKey || isMountedVideo) {
          pendingLocalMediaRef.current[key] = uri;
        } else {
          readyUpdates[key] = uri;
        }
      }
      if (Object.keys(readyUpdates).length > 0) {
        setLocalMedia((prev) => {
          let next: Record<string, string> | null = null;
          for (const [key, uri] of Object.entries(readyUpdates)) {
            if (prev[key] !== uri) {
              if (!next) next = { ...prev };
              next[key] = uri;
            }
          }
          return next ?? prev;
        });
      }
    });
  }, [items]);

  const handleHideFeedPost = useCallback((post: StatusItem) => {
    const current = itemsRef.current;
    const index = current.findIndex((s) => s.id === post.id);
    if (index < 0) return;
    const removed = current[index];
    hiddenFeedIdsRef.current.add(post.id);
    setItems((prev) => prev.filter((s) => s.id !== post.id));
    void hideFeedPost(post.id).catch((err) => {
      hiddenFeedIdsRef.current.delete(post.id);
      setItems((prev) =>
        prev.some((s) => s.id === removed.id)
          ? prev
          : [...prev.slice(0, index), removed, ...prev.slice(index)],
      );
      Alert.alert(
        "Feed",
        err instanceof Error
          ? err.message
          : "Couldn't hide this post. Please try again.",
      );
    });
  }, []);

  const handleFeedFeedback = useCallback(
    (post: StatusItem, feedbackType: FeedFeedbackType) => {
      if (feedbackType === "not_interested") {
        const current = itemsRef.current;
        const index = current.findIndex((s) => s.id === post.id);
        if (index >= 0) {
          const removed = current[index];
          hiddenFeedIdsRef.current.add(post.id);
          setItems((prev) => prev.filter((s) => s.id !== post.id));
          void submitFeedFeedback(post.id, feedbackType).catch((err) => {
            hiddenFeedIdsRef.current.delete(post.id);
            setItems((prev) =>
              prev.some((s) => s.id === removed.id)
                ? prev
                : [...prev.slice(0, index), removed, ...prev.slice(index)],
            );
            Alert.alert(
              "Feed",
              err instanceof Error
                ? err.message
                : "Couldn't update feed preference. Please try again.",
            );
          });
          return;
        }
      }

      void submitFeedFeedback(post.id, feedbackType)
        .then(() => {
          Alert.alert(
            "Feed Updated",
            feedbackType === "show_more"
              ? "We'll show more posts like this in your feed."
              : feedbackType === "show_less"
                ? "We'll show fewer posts like this in your feed."
                : "Post removed from your feed.",
          );
        })
        .catch((err) => {
          Alert.alert(
            "Feed",
            err instanceof Error
              ? err.message
              : "Couldn't update feed preference. Please try again.",
          );
        });
    },
    [],
  );

  const handleLoadMore = useCallback(async () => {
    const request = feedTabs.beginRequest(feedFilter);
    const session = request.session;
    const isCurrentRequest = () => feedTabs.isRequestCurrent(request);
    const canCommitLoadMore = (seq: number, moreSeq: number) =>
      isCurrentRequest() && session.canCommitLoadMore(seq, moreSeq);
    if (!isCurrentRequest()) {
      return;
    }
    if (loadingMore || session.isLoadingMore || session.isRefreshing) {
      return;
    }
    if (savedMode) {
      const { page, totalPages } = savedPagesRef.current;
      if (page >= totalPages) return;
      const { feedSeq: seq, moreSeq } = session.beginLoadMore();
      const editEpochAtStart = getStatusEditEpoch();
      setLoadingMore(true);
      try {
        const res = await dispatch(
          baseApi.endpoints.getSavedStatuses.initiate(
            { page: page + 1, limit: FEED_PAGE_SIZE },
            { forceRefetch: true },
          ),
        ).unwrap();
        if (!canCommitLoadMore(seq, moreSeq)) return;
        savedPagesRef.current = {
          page: res.pagination.page,
          totalPages: res.pagination.totalPages,
        };
        const incoming = reconcileStatusEdits(res.items).map(
          (item) => ({ ...item, savedByMe: true }),
        );
        setItems((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const unique = incoming.filter((p) => !seen.has(p.id));
          return unique.length > 0 ? [...prev, ...unique] : prev;
        });
        setHasMore(res.pagination.page < res.pagination.totalPages);
      } catch {
        // Ignore transient pagination error; user can scroll again.
      } finally {
        if (session.finishLoadMore(moreSeq) && isCurrentRequest()) {
          setLoadingMore(false);
        }
      }
      return;
    }
    if (repostsMode) {
      const { page, totalPages } = repostsPagesRef.current;
      if (page >= totalPages) return;
      const { feedSeq: seq, moreSeq } = session.beginLoadMore();
      setLoadingMore(true);
      try {
        const res = await dispatch(
          baseApi.endpoints.getRepostedStatuses.initiate(
            { page: page + 1, limit: FEED_PAGE_SIZE, userId: repostsUserId },
            { forceRefetch: true },
          ),
        ).unwrap();
        if (!canCommitLoadMore(seq, moreSeq)) return;
        repostsPagesRef.current = {
          page: res.pagination.page,
          totalPages: res.pagination.totalPages,
        };
        const incoming = reconcileStatusEdits(res.items);
        setItems((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const unique = incoming.filter((p) => !seen.has(p.id));
          return unique.length > 0 ? [...prev, ...unique] : prev;
        });
        setHasMore(res.pagination.page < res.pagination.totalPages);
      } catch {
        // Ignore transient pagination error; user can scroll again.
      } finally {
        if (session.finishLoadMore(moreSeq) && isCurrentRequest()) {
          setLoadingMore(false);
        }
      }
      return;
    }
    if (isAuthorFilterMode) {
      const userIds = authorFilterKey.split(",").filter(Boolean);
      const moreUserIds = userIds.filter((userId) => {
        const state = authorPagesRef.current[userId];
        return !state || state.page < state.totalPages;
      });
      if (moreUserIds.length === 0) return;
      const { feedSeq: seq, moreSeq } = session.beginLoadMore();
      const editEpochAtStart = getStatusEditEpoch();
      setLoadingMore(true);
      try {
        const results = await fetchAuthorPosts(
          moreUserIds,
          (userId) => (authorPagesRef.current[userId]?.page ?? 0) + 1,
        );
        if (!canCommitLoadMore(seq, moreSeq)) return;
        for (const result of results) {
          authorPagesRef.current[result.userId] = {
            page: result.page,
            totalPages: result.totalPages,
          };
        }
        const batch = reconcileStatusEdits(
          sortByCreatedDesc(results.flatMap((r) => r.items)),
          editEpochAtStart,
        );
        if (singleAuthorId && results.length === 1) {
          appendProfilePostsPage(singleAuthorId, {
            items: batch,
            page: results[0].page,
            totalPages: results[0].totalPages,
            total: results[0].total,
          });
        }
        setItems((prev) =>
          appendFeedItems(prev, batch, hiddenFeedIdsRef.current),
        );
        setOwnOffline(false);
      } catch (err) {
        if (canCommitLoadMore(seq, moreSeq) && isNetworkError(err)) {
          setOwnOffline(true);
        }
      } finally {
        if (session.finishLoadMore(moreSeq) && isCurrentRequest()) {
          setLoadingMore(false);
        }
      }
      return;
    }
    const canLoadQmeet = session.canStartLoadMore(hasMore, nextCursor);
    const canLoadBluesky =
      isMainHomeFeed &&
      feedFilter === "discover" &&
      isBlueskyFeedEnabled() &&
      blueskyHasMoreRef.current &&
      Boolean(blueskyCursorRef.current);
    if (!canLoadQmeet && !canLoadBluesky) {
      return;
    }
    const cursor = nextCursor;
    const bskyCursor = blueskyCursorRef.current;
    const { feedSeq: seq, moreSeq } = session.beginLoadMore();
    const editEpochAtStart = getStatusEditEpoch();
    setLoadingMore(true);
    try {
      const [qmeetResult, blueskyResult] = await Promise.allSettled([
        canLoadQmeet && cursor
          ? runDeduped(
              `feed:${currentUserId}:${feedFilter}:${seq}:${cursor}:${FEED_PAGE_SIZE}`,
              () =>
                getPersonalizedFeed({
                  cursor,
                  limit: FEED_PAGE_SIZE,
                  filter: feedFilter,
                }),
            )
          : Promise.resolve(null),
        canLoadBluesky && bskyCursor
          ? fetchBlueskyWhatsHotFeed({ cursor: bskyCursor })
          : Promise.resolve(null),
      ]);
      if (!canCommitLoadMore(seq, moreSeq)) {
        return;
      }
      const res =
        qmeetResult.status === "fulfilled" ? qmeetResult.value : null;
      const bskyRes =
        blueskyResult.status === "fulfilled" ? blueskyResult.value : null;
      const qmeetItems = res ? reconcileStatusEdits(res.items) : [];
      const bskyItems = bskyRes ? bskyRes.items : [];
      const combined = [...qmeetItems, ...bskyItems];
      if (combined.length > 0) {
        setItems((prev) =>
          appendFeedItems(prev, combined, hiddenFeedIdsRef.current),
        );
      }
      if (res) {
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        setOwnOffline(false);
      }
      if (bskyRes) {
        blueskyCursorRef.current = bskyRes.cursor;
        blueskyHasMoreRef.current = bskyRes.hasMore;
      }
      if (
        qmeetResult.status === "rejected" &&
        isNetworkError(qmeetResult.reason)
      ) {
        setOwnOffline(true);
      }
    } catch (err) {
      if (canCommitLoadMore(seq, moreSeq) && isNetworkError(err)) {
        setOwnOffline(true);
      }
    } finally {
      if (session.finishLoadMore(moreSeq) && isCurrentRequest()) {
        setLoadingMore(false);
      }
    }
  }, [
    authorFilterKey,
    currentUserId,
    feedFilter,
    feedTabs,
    fetchAuthorPosts,
    hasMore,
    isAuthorFilterMode,
    loadingMore,
    nextCursor,
    singleAuthorId,
    sortByCreatedDesc,
  ]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const handler = (payload: {
      statusId: string;
      reactionCount: number;
      reactedByMe: boolean;
    }) => {
      if (!payload?.statusId) return;
      if ((likePendingRef.current.get(payload.statusId) ?? 0) > 0) return;
      likeOptimisticRef.current.set(payload.statusId, {
        reacted: payload.reactedByMe,
        count: payload.reactionCount,
      });
      setItems((prev) =>
        prev.map((s) =>
          s.id === payload.statusId
            ? {
                ...s,
                reactionCount: payload.reactionCount,
                reactedByMe: payload.reactedByMe,
              }
            : s,
        ),
      );
    };
    socket.on(SOCKET_EVENTS.STATUS_REACTION_UPDATED, handler);
    return () => {
      socket.off(SOCKET_EVENTS.STATUS_REACTION_UPDATED, handler);
    };
  }, []);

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

  const handleToggleLike = useCallback(
    (item: StatusItem) => {
      const id = item.id;
      if (item.feedSource === "sponsored") recordAdClickOnce(item);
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
      if (singleAuthorId) {
        updateProfilePostsCacheItems(singleAuthorId, (prev) =>
          prev.map((s) =>
            s.id === id
              ? { ...s, reactedByMe: desired, reactionCount: nextCount }
              : s,
          ),
        );
      }

      const previous = likeChainRef.current.get(id) ?? Promise.resolve();
      let run: Promise<void>;
      run = previous.then(async () => {
        try {
          const res = await toggleStatusReactionMutation({
            statusId: id,
            reacted: desired,
          }).unwrap();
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
    [recordAdClickOnce, singleAuthorId, toggleStatusReactionMutation],
  );

  const toggleVideoMute = useCallback(() => {
    setVideoMuted((m) => !m);
  }, []);

  const resumeActiveVideo = useCallback((videoId: string) => {
    if (!isPaneActiveRef.current || !isAppActiveRef.current) return;
    if (paneTimerRef.current) {
      clearTimeout(paneTimerRef.current);
      paneTimerRef.current = null;
    }
    activeVideoIdRef.current = videoId;
    setActiveVideoId(videoId);
  }, []);

  const handleAudioPlaybackStart = useCallback((item: StatusItem) => {
    if (voiceCommentAudioCoordinator.isRecordingLocked()) return;
    activeAudioIdRef.current = item.id;
    setActiveAudioId(item.id);
    if (activeVideoIdRef.current !== null) {
      activeVideoIdRef.current = null;
      setActiveVideoId(null);
    }
    if (activeVideoKeyRef.current) {
      setCachedMediaInUse(activeVideoKeyRef.current, false);
      activeVideoKeyRef.current = null;
    }
    flushPendingLocalMedia();
    if (item.audioUrl) {
      const key = statusAudioKey(item.id);
      // Reuse already-cached local audio if available; avoid downloading a
      // duplicate copy while StatusAudioPlayer streams the remote track.
      void getCachedMediaUri(key).then((uri) => {
        if (!uri || !isMountedRef.current) return;
        if (activeAudioIdRef.current === item.id) {
          pendingLocalMediaRef.current[key] = uri;
          return;
        }
        delete pendingLocalMediaRef.current[key];
        setLocalMedia((prev) =>
          prev[key] === uri ? prev : { ...prev, [key]: uri },
        );
      });
    }
  }, [flushPendingLocalMedia]);

  const handleVideoAspectRatio = useCallback(
    (postId: string, ratio: number) => {
      if (!Number.isFinite(ratio) || ratio <= 0) return;
      setVideoAspectRatios((prev) => {
        const existing = prev[postId];
        if (existing !== undefined && Math.abs(existing - ratio) < 0.02) {
          return prev;
        }
        return { ...prev, [postId]: ratio };
      });
    },
    [],
  );

  const removeStatusLocal = useCallback(
    (statusId: string) => {
      setItems((prev) => prev.filter((s) => s.id !== statusId));
      if (singleAuthorId) {
        updateProfilePostsCacheItems(singleAuthorId, (prev) =>
          prev.filter((s) => s.id !== statusId),
        );
      }
    },
    [singleAuthorId],
  );

  const removeAuthorStatusesLocal = useCallback(
    (userId: string) => {
      setItems((prev) => prev.filter((s) => s.userId !== userId));
      if (singleAuthorId) {
        updateProfilePostsCacheItems(singleAuthorId, (prev) =>
          prev.filter((s) => s.userId !== userId),
        );
      }
    },
    [singleAuthorId],
  );

  const handleCommentCountChange = useCallback(
    (postId: string, commentCount: number) => {
      setItems((prev) =>
        prev.map((s) => (s.id === postId ? { ...s, commentCount } : s)),
      );
      if (singleAuthorId) {
        updateProfilePostsCacheItems(singleAuthorId, (prev) =>
          prev.map((s) => (s.id === postId ? { ...s, commentCount } : s)),
        );
      }
    },
    [singleAuthorId],
  );

  const isSwitchingTab = isMainHomeFeed && committedFeedTab !== feedFilter;
  const pendingTabCache = isSwitchingTab
    ? cachedTabItems[feedFilter]
    : undefined;
  const exposedItems = isSwitchingTab
    ? (pendingTabCache?.items ?? EMPTY_FEED_ITEMS)
    : items;
  const exposedLoading = isSwitchingTab
    ? !(pendingTabCache?.loaded ?? false)
    : loading;

  return {
    authorFilterKey,
    isAuthorFilterMode,
    singleAuthorId,
    initialScrollOffset: singleAuthorId
      ? (getProfilePostsCache(singleAuthorId)?.scrollOffset ?? 0)
      : 0,
    feedListRef,
    items: exposedItems,
    loading: exposedLoading,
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
    handleToggleSave: useCallback(
      async (item: StatusItem) => {
        const id = item.id;
        if (!id || saveInFlightRef.current.has(id)) return;
        saveInFlightRef.current.add(id);

        const wasSaved = Boolean(item.savedByMe);
        const nextSaved = !wasSaved;
        const prevItems = itemsRef.current;
        const prevIndex = prevItems.findIndex((s) => s.id === id);

        emitStatusSaveState(id, nextSaved);

        try {
          if (nextSaved) {
            await saveStatusMutation({ statusId: id }).unwrap();
          } else {
            await unsaveStatusMutation({ statusId: id }).unwrap();
          }
        } catch (err) {
          emitStatusSaveState(id, wasSaved);
          if (savedMode && !nextSaved && prevIndex >= 0) {
            setItems((curr) =>
              curr.some((s) => s.id === id)
                ? curr
                : [
                    ...curr.slice(0, prevIndex),
                    item,
                    ...curr.slice(prevIndex),
                  ],
            );
          }
          const message =
            err &&
            typeof err === "object" &&
            "data" in err &&
            err.data &&
            typeof (err.data as { message?: unknown }).message === "string"
              ? (err.data as { message: string }).message
              : err instanceof Error
                ? err.message
                : "Could not update saved status.";
          Alert.alert(
            nextSaved ? "Couldn't save post" : "Couldn't unsave post",
            message,
          );
        } finally {
          saveInFlightRef.current.delete(id);
        }
      },
      [saveStatusMutation, savedMode, unsaveStatusMutation],
    ),
    handleRepost: useCallback(
      async (item: StatusItem) => {
        const targetId = item.id;
        if (!targetId || repostInFlightRef.current.has(targetId)) return;
        repostInFlightRef.current.add(targetId);

        const prevReposted = Boolean(item.repostedByMe);
        const prevCount = item.repostCount ?? 0;
        const nextCount = prevReposted ? prevCount : prevCount + 1;
        emitStatusRepostState(targetId, true, nextCount);

        try {
          const res = await repostStatusMutation({ statusId: targetId }).unwrap();
          emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
        } catch (err) {
          emitStatusRepostState(targetId, prevReposted, prevCount);
          const message =
            err &&
            typeof err === "object" &&
            "data" in err &&
            err.data &&
            typeof (err.data as { message?: unknown }).message === "string"
              ? (err.data as { message: string }).message
              : err instanceof Error
                ? err.message
                : "Could not repost.";
          Alert.alert("Couldn't repost", message);
        } finally {
          repostInFlightRef.current.delete(targetId);
        }
      },
      [repostStatusMutation],
    ),
    handleQuoteRepost: useCallback(
      async (item: StatusItem, quoteText: string) => {
        const targetId = item.id;
        if (!targetId || repostInFlightRef.current.has(targetId)) return;
        repostInFlightRef.current.add(targetId);

        const prevReposted = Boolean(item.repostedByMe);
        const prevCount = item.repostCount ?? 0;
        const nextCount = prevReposted ? prevCount : prevCount + 1;
        emitStatusRepostState(targetId, true, nextCount);

        try {
          const res = await quoteRepostStatusMutation({
            statusId: targetId,
            quoteText,
          }).unwrap();
          emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
        } catch (err) {
          emitStatusRepostState(targetId, prevReposted, prevCount);
          const message =
            err &&
            typeof err === "object" &&
            "data" in err &&
            err.data &&
            typeof (err.data as { message?: unknown }).message === "string"
              ? (err.data as { message: string }).message
              : err instanceof Error
                ? err.message
                : "Could not quote repost.";
          Alert.alert("Couldn't quote repost", message);
        } finally {
          repostInFlightRef.current.delete(targetId);
        }
      },
      [quoteRepostStatusMutation],
    ),
    handleUndoRepost: useCallback(
      async (item: StatusItem) => {
        const targetId = item.id;
        if (!targetId || repostInFlightRef.current.has(targetId)) return;
        repostInFlightRef.current.add(targetId);

        const prevReposted = Boolean(item.repostedByMe);
        const prevCount = item.repostCount ?? 0;
        const prevItems = itemsRef.current;
        const prevIndex = prevItems.findIndex((s) => s.id === targetId);
        const nextCount = prevReposted ? Math.max(0, prevCount - 1) : prevCount;
        emitStatusRepostState(targetId, false, nextCount);

        try {
          const res = await undoRepostStatusMutation({ statusId: targetId }).unwrap();
          emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
        } catch (err) {
          emitStatusRepostState(targetId, prevReposted, prevCount);
          if (repostsMode && isViewingOwnReposts && prevIndex >= 0) {
            setItems((curr) =>
              curr.some((s) => s.id === item.id)
                ? curr
                : [...curr.slice(0, prevIndex), item, ...curr.slice(prevIndex)],
            );
          }
          const message =
            err &&
            typeof err === "object" &&
            "data" in err &&
            err.data &&
            typeof (err.data as { message?: unknown }).message === "string"
              ? (err.data as { message: string }).message
              : err instanceof Error
                ? err.message
                : "Could not undo repost.";
          Alert.alert("Couldn't undo repost", message);
        } finally {
          repostInFlightRef.current.delete(targetId);
        }
      },
      [isViewingOwnReposts, repostsMode, undoRepostStatusMutation],
    ),
    handleHideFeedPost,
    handleFeedFeedback,
    removeStatusLocal,
    removeAuthorStatusesLocal,
    handleCommentCountChange,
    toggleVideoMute,
    resumeActiveVideo,
    syncMountedVideoIds,
    flushPendingLocalVideo,
    handleAudioPlaybackStart,
    handleVideoAspectRatio,
    handlePollUpdated: useCallback(
      (statusId: string, updatedPoll: import("@/types/chat").PollData) => {
        setItems((prev) => {
          let changed = false;
          const next = prev.map((post) => {
            if (post.id !== statusId) return post;
            changed = true;
            return { ...post, poll: updatedPoll };
          });
          return changed ? next : prev;
        });
        if (singleAuthorId) {
          updateProfilePostsCacheItems(singleAuthorId, (prev) => {
            let changed = false;
            const next = prev.map((post) => {
              if (post.id !== statusId) return post;
              changed = true;
              return { ...post, poll: updatedPoll };
            });
            return changed ? next : prev;
          });
        }
      },
      [singleAuthorId],
    ),
  };
}
