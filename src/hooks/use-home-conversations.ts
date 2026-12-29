import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { listConversations } from "@/services/api/conversations.api";
import { isNetworkError } from "@/services/cache/offline-cache";
import { useConnectivity } from "@/services/network/connectivity";
import {
  getActivePushConversationId,
  syncAppBadgeCount,
} from "@/services/notifications/push-notifications";
import { connectMobileSocket, SOCKET_EVENTS } from "@/services/socket";
import type { Chat, Message } from "@/types/chat";

const CONVERSATION_PAGE_LIMIT = 25;
const CONVERSATION_FRESH_MS = 10_000;
const FOREGROUND_REFRESH_COOLDOWN_MS = 15_000;

/**
 * Manages Home conversation list state, socket real-time synchronization,
 * foreground resyncs, unread totals, and OS app-icon badge updates.
 */
export function useHomeConversations(currentUserId: string) {
  const [chats, setChats] = useState<Chat[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [refreshingChats, setRefreshingChats] = useState(false);
  const [chatsError, setChatsError] = useState<string | null>(null);
  const [socketOnline, setSocketOnline] = useState(false);
  const { isOffline } = useConnectivity();
  const prevOfflineRef = useRef(isOffline);
  const lastFetchedAtRef = useRef(0);
  const loadInFlightRef = useRef<Promise<void> | null>(null);
  const hadDisconnectRef = useRef(false);

  const seenMessageIdsRef = useRef<Set<string>>(new Set());

  const loadHomeData = useCallback(async (isRefresh = false) => {
    if (loadInFlightRef.current) {
      return loadInFlightRef.current;
    }
    if (isRefresh) setRefreshingChats(true);
    else setLoadingChats(true);
    setChatsError(null);

    const task = (async () => {
      try {
        const convRes = await listConversations({
          page: 1,
          limit: CONVERSATION_PAGE_LIMIT,
        });
        lastFetchedAtRef.current = Date.now();
        setChats(convRes.items);
        setChatsError(null);
      } catch (err) {
        if (isNetworkError(err)) {
          setChatsError(null);
        } else {
          setChatsError(
            err instanceof Error
              ? err.message
              : "Failed to load conversations",
          );
        }
      } finally {
        loadInFlightRef.current = null;
        setLoadingChats(false);
        setRefreshingChats(false);
      }
    })();

    loadInFlightRef.current = task;
    return task;
  }, []);

  useEffect(() => {
    if (prevOfflineRef.current && !isOffline) {
      void loadHomeData(true);
    }
    prevOfflineRef.current = isOffline;
  }, [isOffline, loadHomeData]);

  useEffect(() => {
    let active = true;
    lastFetchedAtRef.current = 0;

    void listConversations({ page: 1, limit: CONVERSATION_PAGE_LIMIT })
      .then((convRes) => {
        if (!active) return;
        lastFetchedAtRef.current = Date.now();
        setChats(convRes.items);
      })
      .catch((err) => {
        if (!active) return;
        if (isNetworkError(err)) {
          setChatsError(null);
        } else {
          setChatsError(
            err instanceof Error
              ? err.message
              : "Failed to load conversations",
          );
        }
      })
      .finally(() => {
        if (active) setLoadingChats(false);
      });

    return () => {
      active = false;
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    let mounted = true;
    let activeSocket: Awaited<ReturnType<typeof connectMobileSocket>> = null;

    const handleConnect = () => {
      if (!mounted) return;
      setSocketOnline(true);
      const needsRefresh =
        hadDisconnectRef.current ||
        Date.now() - lastFetchedAtRef.current >= CONVERSATION_FRESH_MS;
      if (needsRefresh) {
        hadDisconnectRef.current = false;
        void loadHomeData(true);
      }
    };

    const handleDisconnect = () => {
      if (!mounted) return;
      // Socket.IO disconnects can happen temporarily in the background or
      // during transport upgrades; never mark the user offline here.
      setSocketOnline(false);
      hadDisconnectRef.current = true;
    };

    const handleMessageNew = (msg: Message) => {
      if (seenMessageIdsRef.current.has(msg.id)) return;
      seenMessageIdsRef.current.add(msg.id);
      if (seenMessageIdsRef.current.size > 200) {
        const oldest = seenMessageIdsRef.current.values().next().value;
        if (oldest) seenMessageIdsRef.current.delete(oldest);
      }

      setChats((prev) => {
        const exists = prev.some((c) => c.id === msg.conversationId);
        if (!exists) {
          void loadHomeData(true);
          return prev;
        }
        const isCurrentChat =
          getActivePushConversationId() === msg.conversationId;
        const isFromOther = msg.senderId !== currentUserId;
        return prev
          .map((c) => {
            if (c.id !== msg.conversationId) return c;
            return {
              ...c,
              lastMessage: msg.content || `[${msg.messageType}]`,
              lastMessageAt: msg.createdAt,
              unreadCount:
                isCurrentChat || !isFromOther ? 0 : c.unreadCount + 1,
            };
          })
          .sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            const ta = new Date(a.lastMessageAt ?? a.updatedAt).getTime();
            const tb = new Date(b.lastMessageAt ?? b.updatedAt).getTime();
            return tb - ta;
          });
      });
    };

    const handleConvRead = (payload: {
      conversationId: string;
      userId: string;
    }) => {
      if (payload.userId !== currentUserId) return;
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId ? { ...c, unreadCount: 0 } : c,
        ),
      );
    };

    const handleConvDeleted = (payload: { conversationId: string }) => {
      setChats((prev) => prev.filter((c) => c.id !== payload.conversationId));
    };

    const handleMuteUpdated = (payload: {
      conversationId: string;
      muted: boolean;
    }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId ? { ...c, muted: payload.muted } : c,
        ),
      );
    };

    const handleArchiveUpdated = (payload: {
      conversationId: string;
      archived: boolean;
    }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId
            ? { ...c, archived: payload.archived }
            : c,
        ),
      );
    };

    const handleUserOnline = (payload: { userId: string }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.participant?.id === payload.userId
            ? {
                ...c,
                online: true,
                participant: { ...c.participant, online: true },
              }
            : c,
        ),
      );
    };

    const handleUserOffline = (payload: {
      userId: string;
      lastSeen: string;
    }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.participant?.id === payload.userId
            ? {
                ...c,
                online: false,
                participant: {
                  ...c.participant,
                  online: false,
                  lastSeen: payload.lastSeen,
                },
              }
            : c,
        ),
      );
    };

    const handleRelationshipUpdated = (payload: {
      userOneId: string;
      userTwoId: string;
      relationshipStatus: "pending" | "accepted" | "blocked";
      requestStatus: "pending" | "accepted" | "rejected";
      blockedBy: string | null;
      conversationIds?: string[];
    }) => {
      const convSet = new Set(payload.conversationIds ?? []);
      const isBlocked = payload.relationshipStatus === "blocked";
      setChats((prev) =>
        prev.map((c) => {
          const matchesConv = convSet.has(c.id);
          const peerId = c.participant?.id;
          const matchesPeer =
            c.type === "private" &&
            Boolean(peerId) &&
            (peerId === payload.userOneId || peerId === payload.userTwoId);
          if (!matchesConv && !matchesPeer) return c;
          return {
            ...c,
            relationshipStatus: payload.relationshipStatus,
            requestStatus: payload.requestStatus,
            blockedBy: payload.blockedBy,
            online: isBlocked ? false : c.online,
            participant: c.participant
              ? {
                  ...c.participant,
                  online: isBlocked ? false : c.participant.online,
                  lastSeen: isBlocked ? null : c.participant.lastSeen,
                }
              : c.participant,
          };
        }),
      );
    };

    void connectMobileSocket().then((sock) => {
      if (!sock || !mounted) return;
      activeSocket = sock;
      setSocketOnline(sock.connected);
      sock.on("connect", handleConnect);
      sock.on("disconnect", handleDisconnect);
      sock.on(SOCKET_EVENTS.MESSAGE_NEW, handleMessageNew);
      sock.on(SOCKET_EVENTS.CONVERSATION_READ, handleConvRead);
      sock.on(SOCKET_EVENTS.CONVERSATION_DELETED, handleConvDeleted);
      sock.on(SOCKET_EVENTS.CONVERSATION_MUTE_UPDATED, handleMuteUpdated);
      sock.on(SOCKET_EVENTS.CONVERSATION_ARCHIVE_UPDATED, handleArchiveUpdated);
      sock.on(SOCKET_EVENTS.USER_ONLINE, handleUserOnline);
      sock.on(SOCKET_EVENTS.USER_OFFLINE, handleUserOffline);
      sock.on(SOCKET_EVENTS.RELATIONSHIP_UPDATED, handleRelationshipUpdated);
    });

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" || !mounted) return;
      void connectMobileSocket().then((sock) => {
        if (sock && mounted) setSocketOnline(sock.connected);
      });
      if (
        Date.now() - lastFetchedAtRef.current >=
        FOREGROUND_REFRESH_COOLDOWN_MS
      ) {
        void loadHomeData(true);
      }
    });

    return () => {
      mounted = false;
      appStateSub.remove();
      if (activeSocket) {
        activeSocket.off("connect", handleConnect);
        activeSocket.off("disconnect", handleDisconnect);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_NEW, handleMessageNew);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_READ, handleConvRead);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_DELETED, handleConvDeleted);
        activeSocket.off(
          SOCKET_EVENTS.CONVERSATION_MUTE_UPDATED,
          handleMuteUpdated,
        );
        activeSocket.off(
          SOCKET_EVENTS.CONVERSATION_ARCHIVE_UPDATED,
          handleArchiveUpdated,
        );
        activeSocket.off(SOCKET_EVENTS.USER_ONLINE, handleUserOnline);
        activeSocket.off(SOCKET_EVENTS.USER_OFFLINE, handleUserOffline);
        activeSocket.off(
          SOCKET_EVENTS.RELATIONSHIP_UPDATED,
          handleRelationshipUpdated,
        );
      }
    };
  }, [currentUserId, loadHomeData]);

  const activeChats = useMemo(() => chats.filter((c) => !c.archived), [chats]);

  const unreadTotal = useMemo(
    () => activeChats.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [activeChats],
  );

  useEffect(() => {
    void syncAppBadgeCount(unreadTotal);
  }, [unreadTotal]);

  const pinnedChats = useMemo(
    () => activeChats.filter((c) => c.pinned),
    [activeChats],
  );

  const markConversationReadLocal = useCallback((conversationId: string) => {
    setChats((prev) =>
      prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)),
    );
  }, []);

  const upsertConversationLocal = useCallback((conversation: Chat) => {
    setChats((prev) => [
      conversation,
      ...prev.filter((c) => c.id !== conversation.id),
    ]);
  }, []);

  return {
    chats,
    activeChats,
    pinnedChats,
    unreadTotal,
    loadingChats,
    refreshingChats,
    chatsError,
    socketOnline,
    isOffline,
    loadHomeData,
    markConversationReadLocal,
    upsertConversationLocal,
  };
}
