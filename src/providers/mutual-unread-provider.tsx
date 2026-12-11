import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import { AppState } from 'react-native';

import { useAuth } from '@/providers/auth-provider';
import {
  getUnreadIncomingMutualCount,
  markMutualRequestAsRead,
} from '@/services/api/friendships.api';
import {
  getMemoryCachedMutualUnreadCount,
  loadCachedMutualUnreadCount,
  saveCachedMutualUnreadCount,
} from '@/services/cache/offline-cache';
import {
  connectMobileSocket,
  getSocket,
  SOCKET_EVENTS,
  type FriendshipRequestNewPayload,
} from '@/services/socket';

export type MutualUnreadContextValue = {
  /** Authoritative unread incoming Mutual-request count (badge source). */
  mutualUnreadCount: number;
  /** Fetch the authoritative count from the server (deduplicated). */
  refreshMutualUnreadCount: () => Promise<number>;
  setMutualUnreadCount: (count: number) => void;
  decrementMutualUnreadCount: () => void;
  /**
   * Stamp one incoming request as viewed (server recipient_read_at):
   * optimistic -1, then the server-returned count is applied; on failure
   * the count is reconciled from the server (never left decremented-only).
   * Concurrent calls for the same request are coalesced.
   */
  markMutualRequestRead: (requestId: string) => Promise<void>;
};

const MutualUnreadContext = createContext<MutualUnreadContextValue | null>(null);

export function useMutualUnread(): MutualUnreadContextValue {
  const value = useContext(MutualUnreadContext);
  if (!value) {
    throw new Error('useMutualUnread must be used within MutualUnreadProvider');
  }
  return value;
}

function sanitizeCount(value: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export function MutualUnreadProvider({ children }: PropsWithChildren) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  // Tier 1 (RAM) seed so the badge never flashes to zero on re-mount;
  // the effect below applies tier 2 (disk) and reconciles with the server.
  const [mutualUnreadCount, setMutualUnreadCountState] = useState(
    () => getMemoryCachedMutualUnreadCount(userId) ?? 0
  );

  const userIdRef = useRef(userId);
  const countRef = useRef(getMemoryCachedMutualUnreadCount(userId) ?? 0);
  const refreshInFlightRef = useRef<Promise<number> | null>(null);
  const markReadInFlightRef = useRef(new Set<string>());

  // Reset per-user state during render when the signed-in user changes
  // (the accepted alternative to resetting state in an effect), matching
  // NotificationsProvider.
  const [prevUserId, setPrevUserId] = useState(userId);
  if (userId !== prevUserId) {
    setPrevUserId(userId);
    setMutualUnreadCountState(0);
  }

  const applyCount = useCallback((next: number) => {
    const safe = sanitizeCount(next);
    countRef.current = safe;
    setMutualUnreadCountState(safe);
    const currentUserId = userIdRef.current;
    if (currentUserId) {
      void saveCachedMutualUnreadCount(currentUserId, safe);
    }
  }, []);

  const refreshMutualUnreadCount = useCallback((): Promise<number> => {
    if (refreshInFlightRef.current) return refreshInFlightRef.current;
    const request = (async () => {
      try {
        const count = await getUnreadIncomingMutualCount();
        applyCount(count);
        return count;
      } catch {
        // Keep the last known count; never reset it on a failed refresh
        // (offline, or an older backend without the endpoint).
        return countRef.current;
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = request;
    return request;
  }, [applyCount]);

  const setMutualUnreadCount = useCallback(
    (count: number) => {
      applyCount(count);
    },
    [applyCount]
  );

  const decrementMutualUnreadCount = useCallback(() => {
    applyCount(countRef.current - 1);
  }, [applyCount]);

  const markMutualRequestRead = useCallback(
    async (requestId: string): Promise<void> => {
      if (!requestId || markReadInFlightRef.current.has(requestId)) return;
      markReadInFlightRef.current.add(requestId);
      // Optimistic: the row was just viewed, so drop the badge by one now;
      // the authoritative server count below corrects any drift.
      applyCount(countRef.current - 1);
      try {
        const result = await markMutualRequestAsRead(requestId);
        if (result.unreadCount !== null) {
          applyCount(result.unreadCount);
        }
      } catch {
        // Stamp failed (offline/older backend): reconcile from the server
        // in the background instead of trusting the optimistic decrement.
        void refreshMutualUnreadCount();
      } finally {
        markReadInFlightRef.current.delete(requestId);
      }
    },
    [applyCount, refreshMutualUnreadCount]
  );

  useEffect(() => {
    userIdRef.current = userId;
    countRef.current = 0;
    if (!userId) {
      return;
    }

    let cancelled = false;
    // Restore the cached count (so the badge does not flash to zero on
    // open), then reconcile with the server.
    void loadCachedMutualUnreadCount(userId).then((cached) => {
      if (!cancelled && cached > 0) applyCount(cached);
    });
    void refreshMutualUnreadCount();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !cancelled) {
        void refreshMutualUnreadCount();
      }
    });

    let detachSocket: (() => void) | undefined;
    void (async () => {
      const socket = getSocket() ?? (await connectMobileSocket());
      if (!socket || cancelled) return;

      const onNewRequest = (payload: FriendshipRequestNewPayload) => {
        if (!payload?.requestId) return;
        if (payload.recipientId && payload.recipientId !== userId) return;
        applyCount(countRef.current + 1);
        // Reconcile with the authoritative server count in the background
        // (guards against duplicate/drifted increments).
        void refreshMutualUnreadCount();
      };

      socket.on(SOCKET_EVENTS.FRIENDSHIP_REQUEST_NEW, onNewRequest);
      detachSocket = () => {
        socket.off(SOCKET_EVENTS.FRIENDSHIP_REQUEST_NEW, onNewRequest);
      };
    })();

    return () => {
      cancelled = true;
      appStateSub.remove();
      detachSocket?.();
    };
  }, [applyCount, refreshMutualUnreadCount, userId]);

  return (
    <MutualUnreadContext.Provider
      value={{
        mutualUnreadCount,
        refreshMutualUnreadCount,
        setMutualUnreadCount,
        decrementMutualUnreadCount,
        markMutualRequestRead,
      }}>
      {children}
    </MutualUnreadContext.Provider>
  );
}
