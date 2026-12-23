import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import { useMutualUnread } from "@/providers/mutual-unread-provider";
import {
  getIncomingMutualRequests,
  getMutualFriends,
  getOutgoingMutualRequests,
} from "@/services/api/friendships.api";
import {
  getMemoryCachedConversations,
  getMemoryCachedMutualList,
  isNetworkError,
  loadCachedConversations,
  loadCachedMutualList,
  runDeduped,
  saveCachedMutualList,
  upsertCachedFriendshipStatus,
} from "@/services/cache/offline-cache";
import { connectMobileSocket } from "@/services/socket";
import {
  baseApi,
  type MutualFriend,
  type MutualRequest,
} from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";
import type { Chat } from "@/types/chat";

const PAGE_LIMIT = 10;

export type MutualTabKey = "incoming" | "all" | "outgoing";
export type MutualLoadMode = "initial" | "refresh" | "more";

export type MutualListState<T> = {
  items: T[];
  page: number;
  totalPages: number;
  total: number;
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  error: string | null;
  loaded: boolean;
};

function initialListState<T>(): MutualListState<T> {
  return {
    items: [],
    page: 1,
    totalPages: 1,
    total: 0,
    loading: false,
    refreshing: false,
    loadingMore: false,
    error: null,
    loaded: false,
  };
}

function dedupeByKey<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Coordinates Mutual tabs (incoming requests, all mutuals, outgoing requests),
 * cache-first pagination, accept/reject/cancel/unmutual mutations with duplicate-tap
 * guards, and socket online/unread status for the shared BottomNavBar.
 */
export function useMutualsData(userId: string, activeTab: MutualTabKey) {
  const dispatch = useAppDispatch();
  const { refreshMutualUnreadCount, markMutualRequestRead } = useMutualUnread();

  const [incoming, setIncoming] = useState<MutualListState<MutualRequest>>(() =>
    initialListState<MutualRequest>(),
  );
  const [outgoing, setOutgoing] = useState<MutualListState<MutualRequest>>(() =>
    initialListState<MutualRequest>(),
  );
  const [allMutual, setAllMutual] = useState<MutualListState<MutualFriend>>(
    () => initialListState<MutualFriend>(),
  );
  const [isOffline, setIsOffline] = useState(false);
  const [actingIds, setActingIds] = useState<ReadonlySet<string>>(new Set());

  const [navOnline, setNavOnline] = useState(false);
  const [navUnreadTotal, setNavUnreadTotal] = useState(() => {
    const cached = userId ? getMemoryCachedConversations(userId) : null;
    return (cached ?? [])
      .filter((c) => !c.archived)
      .reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  });

  const loadSeqRefs = useRef<Record<MutualTabKey, number>>({
    incoming: 0,
    all: 0,
    outgoing: 0,
  });

  const loadRequestTab = useCallback(
    async (
      tab: "incoming" | "outgoing",
      page: number,
      mode: MutualLoadMode,
    ) => {
      const seq = ++loadSeqRefs.current[tab];
      const setState = tab === "incoming" ? setIncoming : setOutgoing;
      const keyOf = (item: MutualRequest) => item.requestId;

      let seededFromMemory = false;
      if (page === 1 && userId) {
        const mem = getMemoryCachedMutualList<MutualRequest>(userId, tab);
        if (mem) {
          seededFromMemory = true;
          setState((prev) => ({
            ...prev,
            items: dedupeByKey(mem.items, keyOf),
            page: mem.page,
            totalPages: mem.totalPages,
            total: mem.total,
            loading: false,
            refreshing: mode === "refresh",
            loadingMore: false,
            error: null,
            loaded: true,
          }));
        }
      }

      if (!seededFromMemory) {
        setState((prev) => ({
          ...prev,
          loading:
            mode === "initial" ||
            (mode === "refresh" && !prev.loaded && prev.items.length === 0),
          refreshing:
            mode === "refresh" && (prev.loaded || prev.items.length > 0),
          loadingMore: mode === "more",
          error: null,
        }));
      }

      if (page === 1 && userId && !seededFromMemory) {
        const disk = await loadCachedMutualList<MutualRequest>(userId, tab);
        if (seq !== loadSeqRefs.current[tab]) return;
        if (disk) {
          setState((prev) => ({
            ...prev,
            items:
              prev.items.length > 0
                ? prev.items
                : dedupeByKey(disk.items, keyOf),
            page: prev.items.length > 0 ? prev.page : disk.page,
            totalPages:
              prev.items.length > 0 ? prev.totalPages : disk.totalPages,
            total: prev.items.length > 0 ? prev.total : disk.total,
            loading: false,
            refreshing: mode === "refresh",
            loadingMore: false,
            error: null,
            loaded: true,
          }));
        }
      }

      try {
        const requestKey = `mutual:${userId || "anon"}:${tab}:${page}`;
        const result = await runDeduped(requestKey, () =>
          tab === "incoming"
            ? getIncomingMutualRequests(page, PAGE_LIMIT)
            : getOutgoingMutualRequests(page, PAGE_LIMIT),
        );
        if (seq !== loadSeqRefs.current[tab]) return;

        const dedupedPageItems = dedupeByKey(result.items, keyOf);
        setIsOffline(false);
        setState((prev) => ({
          ...prev,
          items:
            mode === "more"
              ? dedupeByKey([...prev.items, ...dedupedPageItems], keyOf)
              : dedupedPageItems,
          page: result.pagination.page,
          totalPages: result.pagination.totalPages,
          total: result.pagination.total,
          loading: false,
          refreshing: false,
          loadingMore: false,
          error: null,
          loaded: true,
        }));
        if (page === 1 && userId) {
          void saveCachedMutualList(userId, tab, {
            items: dedupedPageItems,
            page: result.pagination.page,
            totalPages: result.pagination.totalPages,
            total: result.pagination.total,
          });
        }
      } catch (err) {
        if (seq !== loadSeqRefs.current[tab]) return;
        setIsOffline(isNetworkError(err));
        setState((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          loadingMore: false,
          loaded: true,
          error: prev.items.length > 0 ? null : "Couldn't load mutuals",
        }));
      }
    },
    [userId],
  );

  const loadAllMutual = useCallback(
    async (page: number, mode: MutualLoadMode) => {
      const seq = ++loadSeqRefs.current.all;
      const keyOf = (item: MutualFriend) => item.user.id;

      let seededFromMemory = false;
      if (page === 1 && userId) {
        const mem = getMemoryCachedMutualList<MutualFriend>(userId, "all");
        if (mem) {
          seededFromMemory = true;
          setAllMutual((prev) => ({
            ...prev,
            items: dedupeByKey(mem.items, keyOf),
            page: mem.page,
            totalPages: mem.totalPages,
            total: mem.total,
            loading: false,
            refreshing: mode === "refresh",
            loadingMore: false,
            error: null,
            loaded: true,
          }));
        }
      }

      if (!seededFromMemory) {
        setAllMutual((prev) => ({
          ...prev,
          loading:
            mode === "initial" ||
            (mode === "refresh" && !prev.loaded && prev.items.length === 0),
          refreshing:
            mode === "refresh" && (prev.loaded || prev.items.length > 0),
          loadingMore: mode === "more",
          error: null,
        }));
      }

      if (page === 1 && userId && !seededFromMemory) {
        const disk = await loadCachedMutualList<MutualFriend>(userId, "all");
        if (seq !== loadSeqRefs.current.all) return;
        if (disk) {
          setAllMutual((prev) => ({
            ...prev,
            items:
              prev.items.length > 0
                ? prev.items
                : dedupeByKey(disk.items, keyOf),
            page: prev.items.length > 0 ? prev.page : disk.page,
            totalPages:
              prev.items.length > 0 ? prev.totalPages : disk.totalPages,
            total: prev.items.length > 0 ? prev.total : disk.total,
            loading: false,
            refreshing: mode === "refresh",
            loadingMore: false,
            error: null,
            loaded: true,
          }));
        }
      }

      try {
        const requestKey = `mutual:${userId || "anon"}:all:${page}`;
        const result = await runDeduped(requestKey, () =>
          getMutualFriends(page, PAGE_LIMIT),
        );
        if (seq !== loadSeqRefs.current.all) return;

        const dedupedPageItems = dedupeByKey(result.items, keyOf);
        setIsOffline(false);
        setAllMutual((prev) => ({
          ...prev,
          items:
            mode === "more"
              ? dedupeByKey([...prev.items, ...dedupedPageItems], keyOf)
              : dedupedPageItems,
          page: result.pagination.page,
          totalPages: result.pagination.totalPages,
          total: result.pagination.total,
          loading: false,
          refreshing: false,
          loadingMore: false,
          error: null,
          loaded: true,
        }));
        if (page === 1 && userId) {
          void saveCachedMutualList(userId, "all", {
            items: dedupedPageItems,
            page: result.pagination.page,
            totalPages: result.pagination.totalPages,
            total: result.pagination.total,
          });
        }
      } catch (err) {
        if (seq !== loadSeqRefs.current.all) return;
        setIsOffline(isNetworkError(err));
        setAllMutual((prev) => ({
          ...prev,
          loading: false,
          refreshing: false,
          loadingMore: false,
          loaded: true,
          error: prev.items.length > 0 ? null : "Couldn't load mutuals",
        }));
      }
    },
    [userId],
  );

  const loadActiveTab = useCallback(
    (tab: MutualTabKey, page: number, mode: MutualLoadMode) => {
      if (tab === "all") return loadAllMutual(page, mode);
      return loadRequestTab(tab, page, mode);
    },
    [loadAllMutual, loadRequestTab],
  );

  useEffect(() => {
    if (!userId) return;
    let mounted = true;
    const sumUnread = (list: Chat[]) =>
      list
        .filter((c) => !c.archived)
        .reduce((sum, c) => sum + (c.unreadCount || 0), 0);
    void loadCachedConversations(userId).then((list) => {
      if (mounted) setNavUnreadTotal(sumUnread(list));
    });
    let activeSocket: Awaited<ReturnType<typeof connectMobileSocket>> = null;
    const onConnect = () => {
      if (mounted) {
        setNavOnline(true);
        setIsOffline(false);
        void loadActiveTab(activeTab, 1, "refresh");
      }
    };
    const onDisconnect = () => {
      if (mounted) setNavOnline(false);
    };
    void connectMobileSocket().then((sock) => {
      if (!sock || !mounted) return;
      activeSocket = sock;
      setNavOnline(sock.connected);
      sock.on("connect", onConnect);
      sock.on("disconnect", onDisconnect);
    });
    return () => {
      mounted = false;
      if (activeSocket) {
        activeSocket.off("connect", onConnect);
        activeSocket.off("disconnect", onDisconnect);
      }
    };
  }, [userId, loadActiveTab, activeTab]);

  const actingRef = useRef<Set<string>>(new Set());

  const withActing = useCallback(
    async (id: string, task: () => Promise<void>): Promise<boolean> => {
      if (actingRef.current.has(id)) return false;
      actingRef.current.add(id);
      setActingIds((prev) => new Set(prev).add(id));
      try {
        await task();
        return true;
      } catch (err) {
        if (isNetworkError(err)) {
          setIsOffline(true);
          Alert.alert(
            "Mutual",
            "You are currently offline. Please try again when you are back online.",
          );
        } else if (
          err instanceof Error &&
          err.message &&
          !/Request failed \(\d+\)/.test(err.message)
        ) {
          Alert.alert("Mutual", err.message);
        } else {
          Alert.alert("Mutual", "Something went wrong. Please try again.");
        }
        return false;
      } finally {
        actingRef.current.delete(id);
        setActingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [],
  );

  const handleAccept = useCallback(
    (request: MutualRequest) => {
      void withActing(request.requestId, async () => {
        await dispatch(
          baseApi.endpoints.acceptMutualRequest.initiate(request.requestId),
        ).unwrap();
        upsertCachedFriendshipStatus(
          userId,
          request.user.id,
          { status: "mutual", requestId: null },
          { authoritative: true },
        );
        void refreshMutualUnreadCount();
        setIncoming((prev) => ({
          ...prev,
          items: prev.items.filter(
            (item) => item.requestId !== request.requestId,
          ),
          total: Math.max(0, prev.total - 1),
        }));
      });
    },
    [dispatch, refreshMutualUnreadCount, userId, withActing],
  );

  const handleReject = useCallback(
    (request: MutualRequest) => {
      void withActing(request.requestId, async () => {
        await dispatch(
          baseApi.endpoints.rejectMutualRequest.initiate(request.requestId),
        ).unwrap();
        upsertCachedFriendshipStatus(
          userId,
          request.user.id,
          { status: "none", requestId: null },
          { authoritative: true },
        );
        void refreshMutualUnreadCount();
        setIncoming((prev) => ({
          ...prev,
          items: prev.items.filter(
            (item) => item.requestId !== request.requestId,
          ),
          total: Math.max(0, prev.total - 1),
        }));
      });
    },
    [dispatch, refreshMutualUnreadCount, userId, withActing],
  );

  const handleCancel = useCallback(
    (request: MutualRequest) => {
      void withActing(request.requestId, async () => {
        await dispatch(
          baseApi.endpoints.cancelMutualRequest.initiate(request.requestId),
        ).unwrap();
        upsertCachedFriendshipStatus(
          userId,
          request.user.id,
          { status: "none", requestId: null },
          { authoritative: true },
        );
        setOutgoing((prev) => ({
          ...prev,
          items: prev.items.filter(
            (item) => item.requestId !== request.requestId,
          ),
          total: Math.max(0, prev.total - 1),
        }));
      });
    },
    [dispatch, userId, withActing],
  );

  const handleUnmutual = useCallback(
    (friend: MutualFriend) => {
      Alert.alert(
        "Unmutual",
        `Remove ${friend.user.name} from your Mutual connections?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Unmutual",
            style: "destructive",
            onPress: () =>
              void withActing(friend.user.id, async () => {
                await dispatch(
                  baseApi.endpoints.unmutualUser.initiate(friend.user.id),
                ).unwrap();
                upsertCachedFriendshipStatus(
                  userId,
                  friend.user.id,
                  { status: "none", requestId: null },
                  { authoritative: true },
                );
                setAllMutual((prev) => ({
                  ...prev,
                  items: prev.items.filter(
                    (item) => item.user.id !== friend.user.id,
                  ),
                  total: Math.max(0, prev.total - 1),
                }));
              }),
          },
        ],
      );
    },
    [dispatch, userId, withActing],
  );

  const markIncomingViewed = useCallback(
    (item: MutualRequest) => {
      if (item.recipientReadAt) return;
      void markMutualRequestRead(item.requestId);
      setIncoming((prev) => ({
        ...prev,
        items: prev.items.map((i) =>
          i.requestId === item.requestId
            ? { ...i, recipientReadAt: new Date().toISOString() }
            : i,
        ),
      }));
    },
    [markMutualRequestRead],
  );

  const activeState =
    activeTab === "incoming"
      ? incoming
      : activeTab === "outgoing"
        ? outgoing
        : allMutual;

  const handleLoadMore = useCallback(() => {
    if (
      activeState.loading ||
      activeState.refreshing ||
      activeState.loadingMore
    ) {
      return;
    }
    if (activeState.page >= activeState.totalPages) return;
    void loadActiveTab(activeTab, activeState.page + 1, "more");
  }, [activeState, activeTab, loadActiveTab]);

  return {
    incomingTotal: incoming.total,
    activeState,
    isOffline,
    actingIds,
    navOnline,
    navUnreadTotal,
    loadActiveTab,
    handleAccept,
    handleReject,
    handleCancel,
    handleUnmutual,
    markIncomingViewed,
    handleLoadMore,
  };
}
