import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import {
  deleteStatus,
  getPublicStatuses,
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from "@/services/api/statuses.api";
import {
  cacheMediaFile,
  getCachedMediaUri,
  isNetworkError,
  loadCachedStatuses,
  saveCachedStatuses,
  setCachedMediaInUse,
} from "@/services/cache/offline-cache";
import { SOCKET_EVENTS, getSocket } from "@/services/socket";
import type { Chat, StatusItem } from "@/types/chat";
import { ManagedRemoteImage } from "@/components/ManagedRemoteImage";
import { AvatarBadge } from "./AvatarBadge";
import { OfflineBanner } from "./OfflineBanner";
import { ShareStatusModal } from "./ShareStatusModal";
import { StatusMusicBadge } from "./StatusMusicBadge";
import { StatusVideoPlayer } from "./StatusVideoPlayer";

const PAGE_SIZE = 10;

function statusImageKey(statusId: string): string {
  return `status-image:${statusId}`;
}

function statusVideoKey(statusId: string): string {
  return `status-video:${statusId}`;
}

const FEED_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 60 };

type MenuAnchorNode = {
  measureInWindow: (
    callback: (x: number, y: number, width: number, height: number) => void
  ) => void;
};

const MENU_WIDTH = 190;
const MENU_HEIGHT = 52;
const MENU_MARGIN = 12;
const MENU_GAP = 6;

function getContrastTextColor(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#FFFFFF";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.55 ? "#17232C" : "#FFFFFF";
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return new Date(iso).toLocaleDateString();
}

function FilledHeartIcon({
  size = 24,
  color = "#F43F5E",
}: {
  size?: number;
  color?: string;
}) {
  // Pure-View heart (rotated square + two lobes): solid `color` fill on
  // every platform, no font glyph or SF/Material symbol-name dependency,
  // and the geometry fits inside the `size` box so nothing is clipped.
  const lobe = size * 0.52;
  const square = size * 0.52;
  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: square,
          height: square,
          backgroundColor: color,
          transform: [{ rotate: "-45deg" }],
          marginTop: size * 0.14,
          borderRadius: size * 0.06,
        }}
      />
      <View
        style={{
          position: "absolute",
          width: lobe,
          height: lobe,
          borderRadius: lobe / 2,
          backgroundColor: color,
          top: size * 0.14,
          left: size * 0.12,
        }}
      />
      <View
        style={{
          position: "absolute",
          width: lobe,
          height: lobe,
          borderRadius: lobe / 2,
          backgroundColor: color,
          top: size * 0.14,
          right: size * 0.12,
        }}
      />
    </View>
  );
}

type StatusPanelProps = {
  currentUserId: string;
  chats: Chat[];
  onBack?: () => void;
  onOpenChatWithUser: (userId: string) => void;
  /** Bump after a new post is created (PostsButton composer) to refresh the feed. */
  refreshKey?: number;
  /** Connectivity signal from the home shell (socket/API failures). */
  isOffline?: boolean;
};

export function StatusPanel({
  currentUserId,
  chats,
  onBack,
  onOpenChatWithUser,
  refreshKey,
  isOffline: isOfflineProp,
}: StatusPanelProps) {
  const theme = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const [items, setItems] = useState<StatusItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuTarget, setMenuTarget] = useState<StatusItem | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  // Feed video playback: only the topmost visible video plays, muted by
  // default; the mute preference is shared across all videos.
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [videoMuted, setVideoMuted] = useState(true);
  const [isAppActive, setIsAppActive] = useState(
    AppState.currentState === "active",
  );
  const [ownOffline, setOwnOffline] = useState(false);
  const [localMedia, setLocalMedia] = useState<Record<string, string>>({});
  const [mediaChecked, setMediaChecked] = useState<Record<string, boolean>>(
    {},
  );
  const effectiveOffline = ownOffline || Boolean(isOfflineProp);

  const feedSeqRef = useRef(0);
  const activeVideoIdRef = useRef<string | null>(null);
  const activeVideoKeyRef = useRef<string | null>(null);
  const pendingLocalMediaRef = useRef<Record<string, string>>({});
  const menuButtonRefs = useRef<Map<string, MenuAnchorNode>>(new Map());
  // Like-toggle bookkeeping (per post id, see handleToggleLike):
  const likeSeqRef = useRef<Map<string, number>>(new Map()); // latest tap sequence
  const likePendingRef = useRef<Map<string, number>>(new Map()); // unsettled taps
  const likeChainRef = useRef<Map<string, Promise<void>>>(new Map()); // serialized requests
  const likeOptimisticRef = useRef<
    Map<string, { reacted: boolean; count: number }>
  >(new Map()); // synchronous mirror of optimistic state
  const likeBaseRef = useRef<Map<string, { reacted: boolean; count: number }>>(
    new Map(),
  ); // pre-burst snapshot for rollback

  // Hardware/gesture back returns to the previous tab (existing behavior).
  useEffect(() => {
    if (!onBack) return;
    const handler = () => {
      onBack();
      return true;
    };
    const sub = BackHandler.addEventListener("hardwareBackPress", handler);
    return () => sub.remove();
  }, [onBack]);

  // Pause videos while the app is backgrounded; resume if still visible.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) =>
      setIsAppActive(state === "active"),
    );
    return () => sub.remove();
  }, []);

  const handleViewableItemsChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: { isViewable: boolean; item: StatusItem }[];
    }) => {
      const firstViewable = viewableItems.find((v) => v.isViewable);
      const topItem = firstViewable?.item as StatusItem | undefined;
      const nextActiveId = topItem?.type === "video" ? topItem.id : null;
      activeVideoIdRef.current = nextActiveId;
      setActiveVideoId(nextActiveId);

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

      // Flush any background-downloaded media for videos that are no longer
      // active (their player source can now swap without restarting play).
      const pending = pendingLocalMediaRef.current;
      const flushedKeys = Object.keys(pending).filter(
        (key) => key !== nextVideoKey,
      );
      if (flushedKeys.length > 0) {
        const updates: Record<string, string> = {};
        for (const key of flushedKeys) {
          updates[key] = pending[key];
          delete pending[key];
        }
        setLocalMedia((prev) => ({ ...prev, ...updates }));
      }

      // Download the top viewed video into the shared cache in the
      // background (deduped by the cache manager) for later offline use.
      if (topItem?.type === "video" && topItem.videoUrl) {
        const remoteUrl =
          resolveStatusMediaUrl(topItem.videoUrl) ?? topItem.videoUrl;
        const expiresAt = Date.parse(topItem.expiresAt);
        const key = statusVideoKey(topItem.id);
        void cacheMediaFile({
          key,
          url: remoteUrl,
          kind: "video",
          scope: "status",
          expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
        }).then((uri) => {
          if (!uri) return;
          pendingLocalMediaRef.current[key] = uri;
          if (activeVideoIdRef.current !== topItem.id) {
            const ready = pendingLocalMediaRef.current[key];
            delete pendingLocalMediaRef.current[key];
            if (ready) {
              setLocalMedia((prev) =>
                prev[key] === ready ? prev : { ...prev, [key]: ready },
              );
            }
          }
        });
      }
    },
    [],
  );

  const dedupeStatuses = useCallback((list: StatusItem[]): StatusItem[] => {
    const seen = new Set<string>();
    return list.filter((s) => {
      if (!s?.id || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, []);

  const fetchStatuses = useCallback(
    async (isRefresh = false) => {
      const seq = ++feedSeqRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await getPublicStatuses({ page: 1, limit: PAGE_SIZE });
        if (seq !== feedSeqRef.current) return;
        setOwnOffline(false);
        setItems(dedupeStatuses(res.items));
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
      } catch (err) {
        if (seq !== feedSeqRef.current) return;
        if (isNetworkError(err)) {
          setOwnOffline(true);
          const cached = await loadCachedStatuses(currentUserId);
          if (cached && cached.items.length > 0) {
            if (seq !== feedSeqRef.current) return;
            setItems(cached.items);
            setPage(cached.page);
            setTotalPages(cached.totalPages);
            setError(null);
            return;
          }
        }
        setError(err instanceof Error ? err.message : "Failed to load posts");
      } finally {
        if (seq === feedSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [currentUserId, dedupeStatuses],
  );

  // Initial load, and refetch whenever a new post triggers refreshKey.
  // State is only updated from async callbacks here (loading starts true).
  useEffect(() => {
    let active = true;
    let fetched = false;
    const seq = ++feedSeqRef.current;

    // Show previously fetched posts immediately (identical UI), then
    // replace them when the network fetch succeeds.
    void loadCachedStatuses(currentUserId).then((cached) => {
      if (
        !active ||
        fetched ||
        seq !== feedSeqRef.current ||
        !cached ||
        cached.items.length === 0
      ) {
        return;
      }
      setItems(cached.items);
      setPage(cached.page);
      setTotalPages(cached.totalPages);
      setLoading(false);
    });

    void getPublicStatuses({ page: 1, limit: PAGE_SIZE })
      .then((res) => {
        fetched = true;
        if (!active || seq !== feedSeqRef.current) return;
        setOwnOffline(false);
        setItems(dedupeStatuses(res.items));
        setPage(res.pagination.page);
        setTotalPages(res.pagination.totalPages);
      })
      .catch(async (err) => {
        fetched = true;
        if (!active || seq !== feedSeqRef.current) return;
        if (isNetworkError(err)) {
          setOwnOffline(true);
          const cached = await loadCachedStatuses(currentUserId);
          if (!active || seq !== feedSeqRef.current) return;
          if (cached && cached.items.length > 0) {
            setItems(cached.items);
            setPage(cached.page);
            setTotalPages(cached.totalPages);
            setError(null);
            return;
          }
        }
        setError(err instanceof Error ? err.message : "Failed to load posts");
      })
      .finally(() => {
        if (active && seq === feedSeqRef.current) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [currentUserId, dedupeStatuses, refreshKey]);

  // Persist feed metadata (order preserved) whenever it changes — this also
  // keeps deletions and reaction updates in sync for the next offline open.
  useEffect(() => {
    if (items.length === 0) return;
    void saveCachedStatuses(currentUserId, items, page, totalPages);
  }, [currentUserId, items, page, totalPages]);

  // Resolve which feed media files are already stored locally.
  useEffect(() => {
    if (items.length === 0) return;
    let active = true;
    for (const item of items) {
      const key =
        item.type === "video" && item.videoUrl
          ? statusVideoKey(item.id)
          : item.type === "image" && item.imageUrl
            ? statusImageKey(item.id)
            : null;
      if (!key || mediaChecked[key]) continue;
      void getCachedMediaUri(key).then((uri) => {
        if (!active) return;
        setMediaChecked((prev) =>
          prev[key] ? prev : { ...prev, [key]: true },
        );
        if (uri) {
          setLocalMedia((prev) =>
            prev[key] === uri ? prev : { ...prev, [key]: uri },
          );
        }
      });
    }
    return () => {
      active = false;
    };
  }, [items, mediaChecked]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || page >= totalPages) return;
    const seq = feedSeqRef.current;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const res = await getPublicStatuses({ page: nextPage, limit: PAGE_SIZE });
      if (seq !== feedSeqRef.current) return;
      const nextItems = dedupeStatuses(res.items);
      setItems((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return [...prev, ...nextItems.filter((s) => !seen.has(s.id))];
      });
      setPage(res.pagination.page);
      setTotalPages(res.pagination.totalPages);
      setOwnOffline(false);
    } catch (err) {
      // Keep existing items; pull-to-refresh can retry.
      if (isNetworkError(err)) setOwnOffline(true);
    } finally {
      setLoadingMore(false);
    }
  }, [dedupeStatuses, loadingMore, page, totalPages]);

  // Live love/reaction updates from other users.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const handler = (payload: {
      statusId: string;
      reactionCount: number;
      reactedByMe: boolean;
    }) => {
      if (!payload?.statusId) return;
      // Don't let a broadcast overwrite the user's pending optimistic taps;
      // the latest tap's API response reconciles the authoritative count.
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

  const handleToggleLike = useCallback((item: StatusItem) => {
    const id = item.id;
    // Read the latest optimistic state synchronously (never the stale
    // render-time `item`), so rapid taps each flip from the previous tap.
    const current = likeOptimisticRef.current.get(id) ?? {
      reacted: Boolean(item.reactedByMe),
      count: item.reactionCount ?? 0,
    };
    const desired = !current.reacted;
    const nextCount = Math.max(0, current.count + (desired ? 1 : -1));

    const pending = likePendingRef.current.get(id) ?? 0;
    if (pending === 0) {
      // First tap of a burst: remember the server-confirmed base state.
      likeBaseRef.current.set(id, current);
    }
    const seq = (likeSeqRef.current.get(id) ?? 0) + 1;
    likeSeqRef.current.set(id, seq);
    likePendingRef.current.set(id, pending + 1);
    likeOptimisticRef.current.set(id, { reacted: desired, count: nextCount });

    // Optimistic UI updates immediately on every tap — no tap is dropped.
    setItems((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, reactedByMe: desired, reactionCount: nextCount }
          : s,
      ),
    );

    // Serialize requests per post so they cannot race or duplicate; each
    // sends its absolute desired state. A response is applied only if it
    // still belongs to the latest tap — stale responses never overwrite
    // newer user actions. Rollback happens only when the latest tap's
    // request genuinely fails, restoring the pre-burst base state.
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
                ? { ...s, reactedByMe: base.reacted, reactionCount: base.count }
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
  }, []);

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

  const confirmDelete = useCallback((item: StatusItem) => {
    closeMenu();
    Alert.alert("Delete status?", "This status will be removed for everyone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void (async () => {
            try {
              await deleteStatus(item.id);
              setItems((prev) => prev.filter((s) => s.id !== item.id));
            } catch (err) {
              Alert.alert(
                "Could not delete",
                err instanceof Error ? err.message : "Please try again.",
              );
            }
          })();
        },
      },
    ]);
  }, [closeMenu]);

  // Anchor the delete menu to the three-dot button that opened it, clamped
  // inside the window so it never renders off-screen or clipped.
  const effectiveAnchor = menuAnchor ?? {
    x: windowWidth,
    y: MENU_MARGIN + 56,
    width: 0,
    height: 0,
  };
  const menuLeft = Math.min(
    Math.max(effectiveAnchor.x + effectiveAnchor.width - MENU_WIDTH, MENU_MARGIN),
    Math.max(MENU_MARGIN, windowWidth - MENU_WIDTH - MENU_MARGIN)
  );
  const belowMenuTop = effectiveAnchor.y + effectiveAnchor.height + MENU_GAP;
  const rawMenuTop =
    belowMenuTop + MENU_HEIGHT <= windowHeight - MENU_MARGIN
      ? belowMenuTop
      : effectiveAnchor.y - MENU_HEIGHT - MENU_GAP;
  const menuTop = Math.min(
    Math.max(rawMenuTop, MENU_MARGIN),
    Math.max(MENU_MARGIN, windowHeight - MENU_HEIGHT - MENU_MARGIN)
  );

  return (
    <View style={styles.container}>
      <OfflineBanner visible={effectiveOffline} />
      {loading && items.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.error }]}>
            {error}
          </Text>
          <Pressable
            onPress={() => void fetchStatuses()}
            style={[styles.retryBtn, { borderColor: theme.border }]}
          >
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.feedContent}
          initialNumToRender={4}
          viewabilityConfig={FEED_VIEWABILITY_CONFIG}
          onViewableItemsChanged={handleViewableItemsChanged}
          onEndReached={() => void handleLoadMore()}
          onEndReachedThreshold={0.4}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void fetchStatuses(true)}
              tintColor={Brand.colors.primary}
            />
          }
          ListHeaderComponent={
            <View style={styles.feedHeader}>
              <Text style={styles.feedTitle}>qmeet</Text>
            </View>
          }
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                No posts yet
              </Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Posts from Callink users will appear here. Tap Post below to
                create your first post.
              </Text>
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.loadingFooter}>
                <ActivityIndicator color={Brand.colors.primary} />
              </View>
            ) : undefined
          }
          renderItem={({ item }) => {
            const isMine = item.userId === currentUserId;
            const reacted = Boolean(item.reactedByMe);
            const reactionCount = item.reactionCount ?? 0;
            const textBg = item.backgroundColor || "#17232C";
            const textFg = getContrastTextColor(textBg);

            const fontSize =
              (item.textContent?.length ?? 0) <= 90
                ? 28
                : (item.textContent?.length ?? 0) <= 300
                  ? 22
                  : 17;

            const remoteVideoUrl =
              resolveStatusMediaUrl(item.videoUrl) ?? item.videoUrl ?? undefined;
            const remoteImageUrl =
              resolveStatusMediaUrl(item.imageUrl) ??
              item.imageUrl ??
              undefined;
            const videoKey =
              item.type === "video" && item.videoUrl
                ? statusVideoKey(item.id)
                : null;
            const imageKey =
              item.type === "image" && item.imageUrl
                ? statusImageKey(item.id)
                : null;
            const localVideoUri = videoKey ? localMedia[videoKey] : undefined;
            const localImageUri = imageKey ? localMedia[imageKey] : undefined;
            const mediaUnavailableOffline =
              effectiveOffline &&
              ((videoKey !== null &&
                Boolean(mediaChecked[videoKey]) &&
                !localVideoUri) ||
                (imageKey !== null &&
                  Boolean(mediaChecked[imageKey]) &&
                  !localImageUri));
            const unavailableMediaPlaceholder = (
              <View style={styles.mediaBox}>
                <View style={styles.videoPlaceholder}>
                  <SymbolView
                    name={{
                      ios: "exclamationmark.triangle",
                      android: "warning",
                      web: "warning",
                    }}
                    size={28}
                    tintColor="#FFFFFF"
                  />
                </View>
              </View>
            );
            const imageExpiresAt = Date.parse(item.expiresAt);

            return (
              <View style={styles.postItem}>
                {/* Profile Header */}
                <View style={styles.postHeader}>
                  <AvatarBadge
                    uri={item.author?.avatarUrl}
                    name={item.author?.name}
                    size={42}
                  />

                  <View style={styles.authorMeta}>
                    <Text
                      numberOfLines={1}
                      style={[styles.authorName, { color: theme.text }]}
                    >
                      {item.author?.name}
                    </Text>

                    <Text
                      numberOfLines={1}
                      style={[styles.authorSub, { color: theme.textSecondary }]}
                    >
                      @{item.author?.username} ·{" "}
                      {formatRelativeTime(item.createdAt)}
                    </Text>
                  </View>

                  {isMine && (
                    <Pressable
                      ref={(node) => {
                        if (node) menuButtonRefs.current.set(item.id, node);
                        else menuButtonRefs.current.delete(item.id);
                      }}
                      accessibilityLabel="Post options"
                      onPress={() => openMenu(item)}
                      hitSlop={10}
                    >
                      <SymbolView
                        name={{
                          ios: "ellipsis",
                          android: "more_vert",
                          web: "more_vert",
                        }}
                        size={22}
                        tintColor={theme.textSecondary}
                      />
                    </Pressable>
                  )}
                </View>

                {/* Full-width Media - No Card */}
                {item.type === "text" ? (
                  <View style={[styles.textStage, { backgroundColor: textBg }]}>
                    <Text
                      style={[
                        styles.postTextBody,
                        {
                          color: textFg,
                          fontSize,
                          lineHeight: Math.round(fontSize * 1.3),
                        },
                      ]}
                    >
                      {item.textContent}
                    </Text>
                  </View>
                ) : item.type === "video" && item.videoUrl ? (
                  mediaUnavailableOffline ? (
                    unavailableMediaPlaceholder
                  ) : (
                    <View style={styles.videoMediaBox}>
                      <StatusVideoPlayer
                        uri={localVideoUri ?? remoteVideoUrl ?? item.videoUrl}
                      style={styles.videoFill}
                      loop={false}
                      muted={videoMuted}
                      isActive={isAppActive && activeVideoId === item.id}
                      contentFit="cover"
                      dynamicAspectRatio
                    />
                    <Pressable
                      accessibilityLabel={
                        videoMuted ? "Unmute video" : "Mute video"
                      }
                      accessibilityRole="button"
                      onPress={() => setVideoMuted((m) => !m)}
                      style={styles.muteButton}
                      hitSlop={8}
                    >
                      <SymbolView
                        name={{
                          ios: videoMuted
                            ? "speaker.slash.fill"
                            : "speaker.wave.2.fill",
                          android: videoMuted ? "volume_off" : "volume_up",
                          web: videoMuted ? "volume_off" : "volume_up",
                        }}
                        size={18}
                        tintColor="#FFFFFF"
                      />
                    </Pressable>
                    </View>
                  )
                ) : item.imageUrl ? (
                  mediaUnavailableOffline ? (
                    unavailableMediaPlaceholder
                  ) : localImageUri ? (
                    <View style={styles.mediaBox}>
                      <Image
                        source={{ uri: localImageUri }}
                        style={styles.mediaFill}
                        contentFit="cover"
                        recyclingKey={item.id}
                      />
                    </View>
                  ) : remoteImageUrl && imageKey ? (
                    <View style={styles.mediaBox}>
                      <ManagedRemoteImage
                        cacheKey={imageKey}
                        url={remoteImageUrl}
                        scope="status"
                        expiresAt={
                          Number.isFinite(imageExpiresAt)
                            ? imageExpiresAt
                            : null
                        }
                        style={styles.mediaFill}
                        contentFit="cover"
                        recyclingKey={item.id}
                      />
                    </View>
                  ) : (
                    unavailableMediaPlaceholder
                  )
                ) : (
                  unavailableMediaPlaceholder
                )}

                {/* Music */}
                {item.music && (
                  <View style={styles.musicRow}>
                    <StatusMusicBadge
                      track={item.music.track}
                      startSeconds={item.music.startSeconds}
                      endSeconds={item.music.endSeconds}
                    />
                  </View>
                )}

                {/* Actions */}

                <View style={styles.actionBar}>
                  {/* LEFT: LIKE */}
                  <Pressable
                    accessibilityLabel={reacted ? "Remove love" : "Love post"}
                    accessibilityRole="button"
                    onPress={() => void handleToggleLike(item)}
                    style={styles.actionBtn}
                    hitSlop={8}
                  >
                    {reacted ? (
                      <FilledHeartIcon size={25} color="#F43F5E" />
                    ) : (
                      <SymbolView
                        name={{
                          ios: "heart",
                          android: "favorite_border",
                          web: "favorite_border",
                        }}
                        size={25}
                        tintColor={theme.text}
                      />
                    )}

                    {reactionCount > 0 && (
                      <Text style={[styles.actionCount, { color: theme.text }]}>
                        {reactionCount}
                      </Text>
                    )}
                  </Pressable>

                  {/* CENTER: SHARE */}
                  <Pressable
                    accessibilityLabel="Share post"
                    accessibilityRole="button"
                    onPress={() => setShareTarget(item)}
                    hitSlop={8}
                    style={{
                      width: 44,
                      height: 44,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <SymbolView
                      name={{
                        ios: "paperplane",
                        android: "send",
                        web: "send",
                      }}
                      size={21}
                      tintColor={theme.text}
                    />
                  </Pressable>

                  {/* RIGHT: MESSAGE */}
                  {!isMine ? (
                    <Pressable
                      accessibilityLabel={`Message ${item.author?.name ?? "author"}`}
                      accessibilityRole="button"
                      onPress={() => onOpenChatWithUser(item.userId)}
                      style={styles.actionBtn}
                      hitSlop={8}
                    >
                      <SymbolView
                        name={{
                          ios: "bubble.left.and.bubble.right",
                          android: "chat",
                          web: "chat",
                        }}
                        size={24}
                        tintColor={theme.text}
                      />
                    </Pressable>
                  ) : (
                    <View style={styles.actionBtn} />
                  )}
                </View>

                {/* Caption */}
                {item.type !== "text" && item.textContent ? (
                  <Text style={[styles.captionText, { color: theme.text }]}>
                    <Text style={styles.captionAuthor}>
                      {item.author?.name}{" "}
                    </Text>
                    {item.textContent}
                  </Text>
                ) : null}

                {/* Post Separator */}
                <View
                  style={[
                    styles.postSeparator,
                    { backgroundColor: theme.border },
                  ]}
                />
              </View>
            );
          }}
        />
      )}

      {/* Own-post options (Delete) */}
      <Modal
        visible={Boolean(menuTarget)}
        animationType="fade"
        transparent
        onRequestClose={closeMenu}
      >
        <Pressable style={styles.menuBackdrop} onPress={closeMenu}>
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
              <Pressable
                onPress={() => confirmDelete(menuTarget)}
                style={styles.menuItem}
              >
                <Text style={[styles.menuItemDanger, { color: theme.error }]}>
                  Delete Status
                </Text>
              </Pressable>
            ) : null}
          </View>
        </Pressable>
      </Modal>

      <ShareStatusModal
        visible={Boolean(shareTarget)}
        status={shareTarget}
        chats={chats}
        onClose={() => setShareTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },

  centered: {
    alignItems: "center",
    flex: 1,
    gap: 8,
    justifyContent: "center",
    padding: 24,
  },

  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },

  emptySub: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },

  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },

  retryText: {
    fontSize: 13,
    fontWeight: "600",
  },

  // Feed
  feedContent: {
    paddingTop: 8,
    paddingBottom: 24,
  },

  feedHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },

  feedTitle: {
    fontSize: 22,
    fontWeight: "800",
  },

  // Individual post
  postItem: {
    gap: 0,
    width: "100%",
  },

  // Author profile
  postHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },

  authorMeta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },

  authorName: {
    fontSize: 14,
    fontWeight: "700",
  },

  authorSub: {
    fontSize: 12,
  },

  // Full-width image and video
  mediaBox: {
    aspectRatio: 4 / 5,
    backgroundColor: "#000000",
    overflow: "hidden",
    width: "100%",
  },

  // Video: full feed width, height comes from the video's actual aspect
  // ratio (set by StatusVideoPlayer via dynamicAspectRatio).
  videoMediaBox: {
    backgroundColor: "#000000",
    overflow: "hidden",
    width: "100%",
  },

  videoFill: {
    width: "100%",
  },

  muteButton: {
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    borderRadius: 999,
    padding: 8,
    position: "absolute",
    right: 10,
    top: 10,
  },

  mediaFill: {
    flex: 1,
    height: "100%",
    width: "100%",
  },

  videoPlaceholder: {
    alignItems: "center",
    backgroundColor: "#273A48",
    flex: 1,
    justifyContent: "center",
  },

  // Text post
  textStage: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 220,
    paddingHorizontal: 24,
    paddingVertical: 30,
    width: "100%",
  },

  postTextBody: {
    fontWeight: "600",
    textAlign: "center",
  },

  // Caption
  captionText: {
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 14,
    paddingBottom: 14,
  },

  captionAuthor: {
    fontWeight: "700",
  },

  // Music
  musicRow: {
    paddingHorizontal: 14,
    paddingTop: 10,
  },

  // Love, Share, Message

  actionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 54,
  },

  actionBtn: {
    width: 48,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },

  actionCount: {
    fontSize: 13,
    fontWeight: "600",
    includeFontPadding: false,
  },

  // Post divider
  postSeparator: {
    height: StyleSheet.hairlineWidth,
    marginTop: 2,
  },

  loadingFooter: {
    padding: 16,
  },

  // Delete menu: backdrop fills the modal; the card itself is absolutely
  // positioned from the measured three-dot button (see menuLeft/menuTop).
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

  menuItemDanger: {
    fontSize: 15,
    fontWeight: "600",
  },
});
