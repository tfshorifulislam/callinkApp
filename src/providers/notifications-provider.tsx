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
import { getUnreadNotificationCount } from '@/services/api/notifications.api';
import {
  getMemoryCachedUnreadNotificationCount,
  loadCachedUnreadNotificationCount,
  saveCachedUnreadNotificationCount,
} from '@/services/cache/offline-cache';
import {
  connectMobileSocket,
  getSocket,
  SOCKET_EVENTS,
  type NotificationNewPayload,
} from '@/services/socket';

export type NotificationsContextValue = {
  unreadCount: number;
  /** Fetch the authoritative count from the server (deduplicated). */
  refreshUnreadCount: () => Promise<number>;
  setUnreadCount: (count: number) => void;
  decrementUnreadCount: () => void;
  /** Latest `notification:new` event; changes identity/seq per event. */
  lastNewNotification: { seq: number; payload: NotificationNewPayload } | null;
};

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function useNotifications(): NotificationsContextValue {
  const value = useContext(NotificationsContext);
  if (!value) {
    throw new Error('useNotifications must be used within NotificationsProvider');
  }
  return value;
}

function sanitizeCount(value: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export function NotificationsProvider({ children }: PropsWithChildren) {
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  // Tier 1 (RAM) seed so the badge never flashes to zero on re-mount;
  // the effect below applies tier 2 (disk) and reconciles with the server.
  const [unreadCount, setUnreadCountState] = useState(
    () => getMemoryCachedUnreadNotificationCount(userId) ?? 0
  );
  const [lastNewNotification, setLastNewNotification] = useState<{
    seq: number;
    payload: NotificationNewPayload;
  } | null>(null);

  const userIdRef = useRef(userId);
  const countRef = useRef(getMemoryCachedUnreadNotificationCount(userId) ?? 0);
  const refreshInFlightRef = useRef<Promise<number> | null>(null);
  const newSeqRef = useRef(0);

  // Reset per-user state during render when the signed-in user changes
  // (the accepted alternative to resetting state in an effect).
  const [prevUserId, setPrevUserId] = useState(userId);
  if (userId !== prevUserId) {
    setPrevUserId(userId);
    setUnreadCountState(0);
    setLastNewNotification(null);
  }

  const applyCount = useCallback((next: number) => {
    const safe = sanitizeCount(next);
    countRef.current = safe;
    setUnreadCountState(safe);
    const currentUserId = userIdRef.current;
    if (currentUserId) {
      void saveCachedUnreadNotificationCount(currentUserId, safe);
    }
  }, []);

  const refreshUnreadCount = useCallback((): Promise<number> => {
    if (refreshInFlightRef.current) return refreshInFlightRef.current;
    const request = (async () => {
      try {
        const count = await getUnreadNotificationCount();
        applyCount(count);
        return count;
      } catch {
        // Keep the last known count; never reset it on a failed refresh.
        return countRef.current;
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = request;
    return request;
  }, [applyCount]);

  const setUnreadCount = useCallback(
    (count: number) => {
      applyCount(count);
    },
    [applyCount]
  );

  const decrementUnreadCount = useCallback(() => {
    applyCount(countRef.current - 1);
  }, [applyCount]);

  useEffect(() => {
    userIdRef.current = userId;
    countRef.current = 0;
    if (!userId) {
      return;
    }

    let cancelled = false;
    // Restore the cached count (so the badge does not flash to zero on
    // open), then reconcile with the server.
    void loadCachedUnreadNotificationCount(userId).then((cached) => {
      if (!cancelled && cached > 0) applyCount(cached);
    });
    void refreshUnreadCount();

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !cancelled) {
        void refreshUnreadCount();
      }
    });

    let detachSocket: (() => void) | undefined;
    void (async () => {
      const socket = getSocket() ?? (await connectMobileSocket());
      if (!socket || cancelled) return;

      const onNewNotification = (payload: NotificationNewPayload) => {
        if (!payload?.id) return;
        if (payload.recipientId && payload.recipientId !== userId) return;
        applyCount(countRef.current + 1);
        newSeqRef.current += 1;
        setLastNewNotification({ seq: newSeqRef.current, payload });
        // Reconcile with the authoritative server count in the background
        // (guards against duplicate/drifted increments).
        void refreshUnreadCount();
      };

      socket.on(SOCKET_EVENTS.NOTIFICATION_NEW, onNewNotification);
      detachSocket = () => {
        socket.off(SOCKET_EVENTS.NOTIFICATION_NEW, onNewNotification);
      };
    })();

    return () => {
      cancelled = true;
      appStateSub.remove();
      detachSocket?.();
    };
  }, [applyCount, refreshUnreadCount, userId]);

  return (
    <NotificationsContext.Provider
      value={{
        unreadCount,
        refreshUnreadCount,
        setUnreadCount,
        decrementUnreadCount,
        lastNewNotification,
      }}>
      {children}
    </NotificationsContext.Provider>
  );
}
