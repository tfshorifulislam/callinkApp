import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Dimensions,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { BottomNavBar, type HomeBottomTab } from '@/components/shared/navigation/BottomNavBar';
import { useNavBarScrollHandler } from '@/components/shared/navigation/NavBarVisibility';
import { OfflineBanner } from '@/components/shared/OfflineBanner';
import { Brand } from '@/constants/brand';
import {
  useHorizontalSwipe,
  type HorizontalSwipeInfo,
} from '@/hooks/use-horizontal-swipe';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { useMutualUnread } from '@/providers/mutual-unread-provider';
import { useAppDispatch } from '@/store/hooks';
import { baseApi, type MutualFriend, type MutualRequest, type MutualUser } from '@/store/api/baseApi';
import {
  getIncomingMutualRequests,
  getMutualFriends,
  getOutgoingMutualRequests,
} from '@/services/api/friendships.api';
import { connectMobileSocket } from '@/services/socket';
import type { Chat } from '@/types/chat';
import {
  getMemoryCachedConversations,
  getMemoryCachedMutualList,
  loadCachedConversations,
  loadCachedMutualList,
  isNetworkError,
  runDeduped,
  saveCachedMutualList,
  upsertCachedFriendshipStatus,
} from '@/services/cache/offline-cache';

const PAGE_LIMIT = 20;

type TabKey = 'incoming' | 'all' | 'outgoing';
type LoadMode = 'initial' | 'refresh' | 'more';

type ListState<T> = {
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

type AnyListState = ListState<MutualRequest>;
type AnySetter = (
  updater: (prev: AnyListState) => AnyListState
) => void;

function initialListState<T>(): ListState<T> {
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

function dedupeByKey<T>(
  items: T[],
  keyOf: (item: T) => string
): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type MutualThemeColors = ReturnType<typeof useTheme>;

function MutualUserMeta({
  user,
  theme,
}: {
  user: MutualUser;
  theme: MutualThemeColors;
}) {
  return (
    <View style={styles.userMeta}>
      <Text numberOfLines={1} style={[styles.userName, { color: theme.text }]}>
        {user.name}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.userUsername, { color: theme.textSecondary }]}>
        @{user.username}
      </Text>
    </View>
  );
}

type MutualIncomingRowProps = {
  item: MutualRequest;
  theme: MutualThemeColors;
  acting: boolean;
  onOpenProfile: (user: MutualUser) => void;
  onMarkViewed: (item: MutualRequest) => void;
  onAccept: (item: MutualRequest) => void;
  onReject: (item: MutualRequest) => void;
};

const MutualIncomingRow = memo(function MutualIncomingRow({
  item,
  theme,
  acting,
  onOpenProfile,
  onMarkViewed,
  onAccept,
  onReject,
}: MutualIncomingRowProps) {
    return (
      <View
        style={[
          styles.rowCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}>
        <Pressable
          accessibilityLabel={`View profile of ${item.user.name}`}
          onPress={() => {
            onMarkViewed(item);
            onOpenProfile(item.user);
          }}
          style={styles.rowMainPressable}>
          <AvatarBadge uri={item.user.avatarUrl} name={item.user.name} size={48} />
          {<MutualUserMeta user={item.user} theme={theme} />}
        </Pressable>
        <View style={styles.rowActions}>
          <Pressable
            accessibilityLabel={`Reject request from ${item.user.name}`}
            disabled={acting}
            onPress={() => onReject(item)}
            style={[
              styles.rejectButton,
              { borderColor: theme.border, opacity: acting ? 0.6 : 1 },
            ]}>
            {acting ? (
              <ActivityIndicator size="small" color={theme.error} />
            ) : (
              <Text style={[styles.rejectButtonText, { color: theme.error }]}>
                Reject
              </Text>
            )}
          </Pressable>
          <Pressable
            accessibilityLabel={`Accept request from ${item.user.name}`}
            disabled={acting}
            onPress={() => onAccept(item)}
            style={[
              styles.acceptButton,
              {
                backgroundColor: Brand.colors.primary,
                opacity: acting ? 0.6 : 1,
              },
            ]}>
            <Text
              style={[
                styles.acceptButtonText,
                { color: Brand.colors.primaryForeground },
              ]}>
              Accept
            </Text>
          </Pressable>
        </View>
      </View>
    );
});

type MutualOutgoingRowProps = {
  item: MutualRequest;
  theme: MutualThemeColors;
  acting: boolean;
  onOpenProfile: (user: MutualUser) => void;
  onCancel: (item: MutualRequest) => void;
};

const MutualOutgoingRow = memo(function MutualOutgoingRow({
  item,
  theme,
  acting,
  onOpenProfile,
  onCancel,
}: MutualOutgoingRowProps) {
    return (
      <View
        style={[
          styles.rowCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}>
        <Pressable
          accessibilityLabel={`View profile of ${item.user.name}`}
          onPress={() => onOpenProfile(item.user)}
          style={styles.rowMainPressable}>
          <AvatarBadge uri={item.user.avatarUrl} name={item.user.name} size={48} />
          {<MutualUserMeta user={item.user} theme={theme} />}
        </Pressable>
        <View style={styles.rowSideColumn}>
          <View
            style={[
              styles.statusChip,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}>
            <Text
              style={[
                styles.statusChipText,
                { color: theme.textSecondary },
              ]}>
              Pending
            </Text>
          </View>
          <Pressable
            accessibilityLabel={`Cancel request sent to ${item.user.name}`}
            disabled={acting}
            onPress={() => onCancel(item)}
            style={[
              styles.cancelButton,
              { borderColor: theme.border, opacity: acting ? 0.6 : 1 },
            ]}>
            {acting ? (
              <ActivityIndicator size="small" color={theme.textSecondary} />
            ) : (
              <Text
                style={[styles.cancelButtonText, { color: theme.text }]}>
                Cancel Request
              </Text>
            )}
          </Pressable>
        </View>
      </View>
    );
});

type MutualAllRowProps = {
  item: MutualFriend;
  theme: MutualThemeColors;
  acting: boolean;
  onOpenProfile: (user: MutualUser) => void;
  onUnmutual: (item: MutualFriend) => void;
};

const MutualAllRow = memo(function MutualAllRow({
  item,
  theme,
  acting,
  onOpenProfile,
  onUnmutual,
}: MutualAllRowProps) {
    return (
      <View
        style={[
          styles.rowCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}>
        <Pressable
          accessibilityLabel={`View profile of ${item.user.name}`}
          onPress={() => onOpenProfile(item.user)}
          style={styles.rowMainPressable}>
          <AvatarBadge uri={item.user.avatarUrl} name={item.user.name} size={48} />
          {<MutualUserMeta user={item.user} theme={theme} />}
        </Pressable>
        <Pressable
          accessibilityLabel={`Unmutual ${item.user.name}`}
          disabled={acting}
          onPress={() => onUnmutual(item)}
          style={[
            styles.cancelButton,
            { borderColor: theme.border, opacity: acting ? 0.6 : 1 },
          ]}>
          {acting ? (
            <ActivityIndicator size="small" color={theme.textSecondary} />
          ) : (
            <Text style={[styles.cancelButtonText, { color: theme.text }]}>
              Unmutual
            </Text>
          )}
        </Pressable>
      </View>
    );
});

const mutualKeyExtractor = (item: MutualRequest | MutualFriend) => 'requestId' in item ? item.requestId : item.user.id;

export default function MutualScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const mutualScrollHandler = useNavBarScrollHandler('mutual');
  const { refreshMutualUnreadCount, markMutualRequestRead } =
    useMutualUnread();
  const userId = session?.user.id ?? '';
  const dispatch = useAppDispatch();

  // Deep-link entry (e.g. Profile page taps the Mutual count with
  // initialTab=all&from=profile): start on that tab, and Back pops to
  // the caller instead of Status Home.
  const params = useLocalSearchParams<{
    initialTab?: string | string[];
    from?: string | string[];
  }>();
  const initialTabParam = Array.isArray(params.initialTab)
    ? params.initialTab[0]
    : params.initialTab;
  const fromParam = Array.isArray(params.from) ? params.from[0] : params.from;
  const initialTab: TabKey =
    initialTabParam === 'all' || initialTabParam === 'outgoing'
      ? initialTabParam
      : 'incoming';
  const fromProfile = fromParam === 'profile';

  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [incoming, setIncoming] = useState<ListState<MutualRequest>>(() =>
    initialListState<MutualRequest>()
  );
  const [outgoing, setOutgoing] = useState<ListState<MutualRequest>>(() =>
    initialListState<MutualRequest>()
  );
  const [allMutual, setAllMutual] = useState<ListState<MutualFriend>>(() =>
    initialListState<MutualFriend>()
  );
  const [isOffline, setIsOffline] = useState(false);
  const [actingIds, setActingIds] = useState<ReadonlySet<string>>(new Set());

  // BottomNavBar state (shared component, same values as the home shell):
  // unread total seeded from the RAM conversation cache and refreshed
  // from disk; online mirrors the shared socket connection.
  const [navOnline, setNavOnline] = useState(false);
  const [navUnreadTotal, setNavUnreadTotal] = useState(() => {
    const cached = userId ? getMemoryCachedConversations(userId) : null;
    return (cached ?? [])
      .filter((c) => !c.archived)
      .reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  });

  const loadSeqRefs = useRef<Record<TabKey, number>>({
    incoming: 0,
    all: 0,
    outgoing: 0,
  });

  const setters: Record<TabKey, AnySetter> = {
    incoming: setIncoming as unknown as AnySetter,
    all: setAllMutual as unknown as AnySetter,
    outgoing: setOutgoing as unknown as AnySetter,
  };

  const loadTab = useCallback(async (tab: TabKey, page: number, mode: LoadMode) => {
    const seq = ++loadSeqRefs.current[tab];
    const setState = setters[tab];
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
          refreshing: mode === 'refresh',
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
          mode === 'initial' ||
          (mode === 'refresh' && !prev.loaded && prev.items.length === 0),
        refreshing: mode === 'refresh' && (prev.loaded || prev.items.length > 0),
        loadingMore: mode === 'more',
        error: null,
      }));
    }

    if (page === 1 && userId && !seededFromMemory) {
      const disk = await loadCachedMutualList<MutualRequest>(userId, tab);
      if (seq !== loadSeqRefs.current[tab]) return;
      if (disk) {
        setState((prev) => ({
          ...prev,
          items: prev.items.length > 0 ? prev.items : dedupeByKey(disk.items, keyOf),
          page: prev.items.length > 0 ? prev.page : disk.page,
          totalPages: prev.items.length > 0 ? prev.totalPages : disk.totalPages,
          total: prev.items.length > 0 ? prev.total : disk.total,
          loading: false,
          refreshing: mode === 'refresh',
          loadingMore: false,
          error: null,
          loaded: true,
        }));
      }
    }

    try {
      const requestKey = `mutual:${userId || 'anon'}:${tab}:${page}`;
      const result = await runDeduped(requestKey, () =>
        tab === 'incoming'
          ? getIncomingMutualRequests(page, PAGE_LIMIT)
          : getOutgoingMutualRequests(page, PAGE_LIMIT)
      );
      if (seq !== loadSeqRefs.current[tab]) return;

      const dedupedPageItems = dedupeByKey(result.items, keyOf);
      setIsOffline(false);
      setState((prev) => ({
        ...prev,
        items:
          mode === 'more'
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
        // Never store raw/network errors for display: with cached items
        // the list simply stays (offline banner indicates connectivity);
        // without them the friendly empty state below is shown.
        error: prev.items.length > 0 ? null : "Couldn't load mutuals",
      }));
    }
    // setters is rebuilt per render from stable state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // All Mutual tab: same cache-first + deduped pagination pattern as
  // loadTab, backed by the existing getMutualFriends API.
  const loadAllMutual = useCallback(
    async (page: number, mode: LoadMode) => {
      const seq = ++loadSeqRefs.current.all;
      const keyOf = (item: MutualFriend) => item.user.id;

      let seededFromMemory = false;
      if (page === 1 && userId) {
        const mem = getMemoryCachedMutualList<MutualFriend>(userId, 'all');
        if (mem) {
          seededFromMemory = true;
          setAllMutual((prev) => ({
            ...prev,
            items: dedupeByKey(mem.items, keyOf),
            page: mem.page,
            totalPages: mem.totalPages,
            total: mem.total,
            loading: false,
            refreshing: mode === 'refresh',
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
            mode === 'initial' ||
            (mode === 'refresh' && !prev.loaded && prev.items.length === 0),
          refreshing: mode === 'refresh' && (prev.loaded || prev.items.length > 0),
          loadingMore: mode === 'more',
          error: null,
        }));
      }

      if (page === 1 && userId && !seededFromMemory) {
        const disk = await loadCachedMutualList<MutualFriend>(userId, 'all');
        if (seq !== loadSeqRefs.current.all) return;
        if (disk) {
          setAllMutual((prev) => ({
            ...prev,
            items: prev.items.length > 0 ? prev.items : dedupeByKey(disk.items, keyOf),
            page: prev.items.length > 0 ? prev.page : disk.page,
            totalPages: prev.items.length > 0 ? prev.totalPages : disk.totalPages,
            total: prev.items.length > 0 ? prev.total : disk.total,
            loading: false,
            refreshing: mode === 'refresh',
            loadingMore: false,
            error: null,
            loaded: true,
          }));
        }
      }

      try {
        const requestKey = `mutual:${userId || 'anon'}:all:${page}`;
        const result = await runDeduped(requestKey, () =>
          getMutualFriends(page, PAGE_LIMIT)
        );
        if (seq !== loadSeqRefs.current.all) return;

        const dedupedPageItems = dedupeByKey(result.items, keyOf);
        setIsOffline(false);
        setAllMutual((prev) => ({
          ...prev,
          items:
            mode === 'more'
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
          void saveCachedMutualList(userId, 'all', {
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
    [userId]
  );

  const loadActiveTab = useCallback(
    (tab: TabKey, page: number, mode: LoadMode) => {
      if (tab === 'all') return loadAllMutual(page, mode);
      return loadTab(tab, page, mode);
    },
    [loadAllMutual, loadTab]
  );

  // Socket connection for online/offline detection and auto-retry on reconnect.
  // Placed here so loadActiveTab is in scope.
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
        void loadActiveTab(activeTab, 1, 'refresh');
      }
    };
    const onDisconnect = () => {
      if (mounted) setNavOnline(false);
    };
    void connectMobileSocket().then((sock) => {
      if (!sock || !mounted) return;
      activeSocket = sock;
      setNavOnline(sock.connected);
      sock.on('connect', onConnect);
      sock.on('disconnect', onDisconnect);
    });
    return () => {
      mounted = false;
      if (activeSocket) {
        activeSocket.off('connect', onConnect);
        activeSocket.off('disconnect', onDisconnect);
      }
    };
  }, [userId, loadActiveTab, activeTab]);

  const activeState: ListState<MutualRequest> | ListState<MutualFriend> =
    activeTab === 'incoming'
      ? incoming
      : activeTab === 'outgoing'
        ? outgoing
        : allMutual;

  // Hardware back goes straight to Status Home (never Messages, never
  // exits). Registered only while this screen is focused so it cannot
  // fight the home screen's own back handling underneath the stack.
  const goToStatusHome = useCallback(() => {
    router.navigate({
      pathname: '/',
      params: { homeTab: 'status', homeTabAt: String(Date.now()) },
    } as never);
  }, [router]);

  // Opened from the Profile page (from=profile): Back pops the stack,
  // returning to the Profile tab. Otherwise keep Status Home behavior.
  const goBack = useCallback(() => {
    if (fromProfile) {
      router.back();
    } else {
      goToStatusHome();
    }
  }, [fromProfile, goToStatusHome, router]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        goBack();
        return true;
      });
      return () => sub.remove();
    }, [goBack])
  );

  useFocusEffect(
    useCallback(() => {
      void loadActiveTab(activeTab, 1, 'refresh');
    }, [loadActiveTab, activeTab])
  );

  const handleTabPress = useCallback(
    (tab: TabKey) => {
      setActiveTab(tab);
      void loadActiveTab(tab, 1, 'refresh');
    },
    [loadActiveTab]
  );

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
        // Never surface raw network/API errors to the user.
        if (isNetworkError(err)) {
          setIsOffline(true);
          Alert.alert(
            'Mutual',
            'You are currently offline. Please try again when you are back online.'
          );
        } else if (
          err instanceof Error &&
          err.message &&
          !/Request failed \(\d+\)/.test(err.message)
        ) {
          // Surface the backend's exact error message (e.g.
          // "Weekly mutual request limit reached") using the existing
          // Alert.alert pattern, mirroring notifyError in ProfilePanel/
          // StatusPanel.
          Alert.alert('Mutual', err.message);
        } else {
          Alert.alert('Mutual', 'Something went wrong. Please try again.');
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
    []
  );

  // Cache writes removed — mutations update UI optimistically and the next
  // focus/API refresh reconciles with the server.

  const handleAccept = (request: MutualRequest) => {
    void withActing(request.requestId, async () => {
      await dispatch(
        baseApi.endpoints.acceptMutualRequest.initiate(request.requestId),
      ).unwrap();
      upsertCachedFriendshipStatus(
        userId,
        request.user.id,
        { status: 'mutual', requestId: null },
        { authoritative: true }
      );
      void refreshMutualUnreadCount();
      setIncoming((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.requestId !== request.requestId),
        total: Math.max(0, prev.total - 1),
      }));
    });
  };

  const handleReject = (request: MutualRequest) => {
    void withActing(request.requestId, async () => {
      await dispatch(
        baseApi.endpoints.rejectMutualRequest.initiate(request.requestId),
      ).unwrap();
      upsertCachedFriendshipStatus(
        userId,
        request.user.id,
        { status: 'none', requestId: null },
        { authoritative: true }
      );
      void refreshMutualUnreadCount();
      setIncoming((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.requestId !== request.requestId),
        total: Math.max(0, prev.total - 1),
      }));
    });
  };

  const handleCancel = (request: MutualRequest) => {
    void withActing(request.requestId, async () => {
      await dispatch(
        baseApi.endpoints.cancelMutualRequest.initiate(request.requestId),
      ).unwrap();
      upsertCachedFriendshipStatus(
        userId,
        request.user.id,
        { status: 'none', requestId: null },
        { authoritative: true }
      );
      setOutgoing((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.requestId !== request.requestId),
        total: Math.max(0, prev.total - 1),
      }));
    });
  };

  const handleUnmutual = (friend: MutualFriend) => {
    Alert.alert(
      'Unmutual',
      `Remove ${friend.user.name} from your Mutual connections?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unmutual',
          style: 'destructive',
          onPress: () =>
            void withActing(friend.user.id, async () => {
              await dispatch(
                baseApi.endpoints.unmutualUser.initiate(friend.user.id),
              ).unwrap();
              upsertCachedFriendshipStatus(
                userId,
                friend.user.id,
                { status: 'none', requestId: null },
                { authoritative: true }
              );
              setAllMutual((prev) => ({
                ...prev,
                items: prev.items.filter(
                  (item) => item.user.id !== friend.user.id
                ),
                total: Math.max(0, prev.total - 1),
              }));
            }),
        },
      ]
    );
  };

  // BottomNavBar (shared with the home shell): tabs and Post unwind to
  // the home shell with params; the shell consumes homeTab/openComposerAt.
  const handleSelectTab = useCallback(
    (tab: HomeBottomTab) => {
      router.navigate({
        pathname: '/',
        params: { homeTab: tab, homeTabAt: String(Date.now()) },
      } as never);
    },
    [router]
  );

  const handleNavPost = useCallback(() => {
    const ts = String(Date.now());
    router.navigate({
      pathname: '/',
      params: { homeTab: 'status', homeTabAt: ts, openComposerAt: ts },
    } as never);
  }, [router]);

  // Row tap (avatar/name/username) opens that user's profile in the home
  // shell (same viewUser* navigation the Status post headers use). Chat
  // stays available via the separate chat icon button on each row.
  const openUserProfile = useCallback(
    (user: MutualUser) => {
      if (!user?.id) return;
      router.navigate({
        pathname: '/',
        params: {
          homeTab: 'profile',
          viewUserId: user.id,
          viewUsername: user.username ?? '',
          viewName: user.name ?? '',
          viewAvatarUrl: user.avatarUrl ?? '',
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [router]
  );

  // Viewing an incoming request (row tap -> profile) stamps it read via
  // the provider (server recipient_read_at); already-read rows are skipped.
  const markIncomingViewed = useCallback(
    (item: MutualRequest) => {
      if (item.recipientReadAt) return;
      void markMutualRequestRead(item.requestId);
      setIncoming((prev) => ({
        ...prev,
        items: prev.items.map((i) =>
          i.requestId === item.requestId
            ? { ...i, recipientReadAt: new Date().toISOString() }
            : i
        ),
      }));
    },
    [markMutualRequestRead]
  );

  // Horizontal swipes on the content area, banded by distance so the two
  // levels never conflict: a short flick switches Mutual tabs
  // (incoming ⇄ all ⇄ outgoing, existing order); a long swipe covering
  // ~45%+ of the screen width navigates main pages (→ Messages / Profile).
  const handleContentSwipe = useCallback(
    (info: HorizontalSwipeInfo) => {
      if (Math.abs(info.dx) >= Dimensions.get('window').width * 0.45) {
        handleSelectTab(info.direction === 'left' ? 'profile' : 'chat');
        return;
      }
      const order: TabKey[] = ['incoming', 'all', 'outgoing'];
      const idx = order.indexOf(activeTab);
      const nextIdx = info.direction === 'left' ? idx + 1 : idx - 1;
      if (nextIdx < 0 || nextIdx >= order.length) return;
      handleTabPress(order[nextIdx]);
    },
    [activeTab, handleSelectTab, handleTabPress]
  );
  const contentSwipeHandlers = useHorizontalSwipe(handleContentSwipe);

  const handleLoadMore = () => {
    const state = activeState;
    if (state.loading || state.refreshing || state.loadingMore) return;
    if (state.page >= state.totalPages) return;
    void loadActiveTab(activeTab, state.page + 1, 'more');
  };





  const renderSkeleton = () => (
    <View style={styles.skeletonList}>
      {Array.from({ length: 6 }).map((_, index) => (
        <View
          key={index}
          style={[
            styles.rowCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View
            style={[
              styles.skeletonAvatar,
              { backgroundColor: theme.backgroundElement },
            ]}
          />
          <View style={styles.skeletonMeta}>
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: '55%' },
              ]}
            />
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: '35%' },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );

  const tabs: { key: TabKey; label: string }[] = [
    { key: 'incoming', label: 'Mutual Request' },
    { key: 'all', label: 'All Mutual' },
    { key: 'outgoing', label: 'Mutual Sends' },
  ];

  const emptyText =
    activeTab === 'incoming'
      ? 'No mutual requests yet'
      : activeTab === 'all'
        ? "You don't have any mutual friends yet"
        : 'No pending requests';

  // Stable forwards for the memoized Mutual rows: the plain
  // (non-memoized) action handlers are forwarded through refs so
  // row props stay stable; only the acted-on row re-renders when
  // its `acting` flag flips.
  const handleAcceptRef = useRef(handleAccept);
  useEffect(() => {
    handleAcceptRef.current = handleAccept;
  });
  const handleAcceptStable = useCallback(
    (request: MutualRequest) => handleAcceptRef.current(request),
    []
  );
  const handleRejectRef = useRef(handleReject);
  useEffect(() => {
    handleRejectRef.current = handleReject;
  });
  const handleRejectStable = useCallback(
    (request: MutualRequest) => handleRejectRef.current(request),
    []
  );
  const handleCancelRef = useRef(handleCancel);
  useEffect(() => {
    handleCancelRef.current = handleCancel;
  });
  const handleCancelStable = useCallback(
    (request: MutualRequest) => handleCancelRef.current(request),
    []
  );
  const handleUnmutualRef = useRef(handleUnmutual);
  useEffect(() => {
    handleUnmutualRef.current = handleUnmutual;
  });
  const handleUnmutualStable = useCallback(
    (friend: MutualFriend) => handleUnmutualRef.current(friend),
    []
  );
  const handleLoadMoreRef = useRef(handleLoadMore);
  useEffect(() => {
    handleLoadMoreRef.current = handleLoadMore;
  });
  const handleLoadMoreStable = useCallback(() => {
    handleLoadMoreRef.current();
  }, []);

  const renderMutualItem = useCallback(
    ({ item }: { item: MutualRequest | MutualFriend }) => {
      if (activeTab === 'incoming') {
        const req = item as MutualRequest;
        return (
          <MutualIncomingRow
            item={req}
            theme={theme}
            acting={actingIds.has(req.requestId)}
            onOpenProfile={openUserProfile}
            onMarkViewed={markIncomingViewed}
            onAccept={handleAcceptStable}
            onReject={handleRejectStable}
          />
        );
      }
      if (activeTab === 'all') {
        const friend = item as MutualFriend;
        return (
          <MutualAllRow
            item={friend}
            theme={theme}
            acting={actingIds.has(friend.user.id)}
            onOpenProfile={openUserProfile}
            onUnmutual={handleUnmutualStable}
          />
        );
      }
      const req = item as MutualRequest;
      return (
        <MutualOutgoingRow
          item={req}
          theme={theme}
          acting={actingIds.has(req.requestId)}
          onOpenProfile={openUserProfile}
          onCancel={handleCancelStable}
        />
      );
    },
    [
      activeTab,
      theme,
      actingIds,
      openUserProfile,
      markIncomingViewed,
      handleAcceptStable,
      handleRejectStable,
      handleCancelStable,
      handleUnmutualStable,
    ]
  );

  const mutualRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={activeState.refreshing}
        onRefresh={() => void loadActiveTab(activeTab, 1, 'refresh')}
        tintColor={Brand.colors.primary}
      />
    ),
    [activeState.refreshing, activeTab, loadActiveTab]
  );

  const mutualListEmpty = useMemo(
    () => (
      <View style={styles.centered}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>{emptyText}</Text>
      </View>
    ),
    [emptyText, theme]
  );

  const mutualListFooter = useMemo(
    () =>
      activeState.loadingMore ? (
        <View style={styles.footerLoading}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : undefined,
    [activeState.loadingMore]
  );


  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={() => goBack()}
          style={[
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}>
          <SymbolView
            name={{
              ios: 'chevron.left',
              android: 'arrow_back',
              web: 'arrow_back',
            }}
            size={18}
            tintColor={theme.text}
          />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>Mutual</Text>
      </View>

      <View
        style={[
          styles.segmented,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
          },
        ]}>
        {tabs.map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityLabel={tab.label}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => handleTabPress(tab.key)}
              style={[
                styles.segmentButton,
                selected && { backgroundColor: theme.card },
              ]}>
              <Text
                numberOfLines={1}
                style={[
                  styles.segmentLabel,
                  {
                    color: selected ? theme.text : theme.textSecondary,
                    fontWeight: selected ? '700' : '600',
                  },
                ]}>
                {tab.label}
              </Text>
              {tab.key === 'incoming' && incoming.total > 0 ? (
                <View
                  style={[
                    styles.badge,
                    { backgroundColor: theme.error, borderColor: theme.background },
                  ]}>
                  <Text style={styles.badgeText}>
                    {incoming.total > 99 ? '99+' : incoming.total}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      <OfflineBanner visible={isOffline} />

      <View style={styles.flex} {...contentSwipeHandlers}>
      {activeState.loading && activeState.items.length === 0 ? (
        renderSkeleton()
      ) : activeState.error && activeState.items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            Couldn&apos;t load mutuals
          </Text>
          <Pressable
            onPress={() => void loadActiveTab(activeTab, 1, 'refresh')}
            style={[
              styles.retryButton,
              {
                backgroundColor: Brand.colors.primary,
                borderColor: theme.border,
              },
            ]}>
            <Text
              style={[
                styles.retryButtonText,
                { color: Brand.colors.primaryForeground },
              ]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList<MutualRequest | MutualFriend>
          data={
            activeTab === 'incoming'
              ? incoming.items
              : activeTab === 'outgoing'
                ? outgoing.items
                : allMutual.items
          }
          keyExtractor={mutualKeyExtractor}
          renderItem={renderMutualItem}
          initialNumToRender={8}
          windowSize={7}
          maxToRenderPerBatch={6}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={
            activeState.items.length === 0
              ? styles.listContentEmpty
              : styles.listContent
          }
          refreshControl={mutualRefreshControl}
          onScroll={mutualScrollHandler}
          scrollEventThrottle={16}
          onEndReached={handleLoadMoreStable}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={mutualListEmpty}
          ListFooterComponent={mutualListFooter}
        />
      )}
      </View>

      <BottomNavBar
        activeTab="mutual"
        unreadTotal={navUnreadTotal}
        avatarUrl={session?.user.avatarUrl ?? null}
        name={session?.user.name ?? 'QMeet User'}
        online={navOnline}
        onSelectTab={handleSelectTab}
        onPost={handleNavPost}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 12,
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  title: {
    fontSize: 20,
    fontWeight: '800',
  },
  segmented: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    marginHorizontal: 16,
    padding: 3,
  },
  segmentButton: {
    alignItems: 'center',
    borderRadius: 13,
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 9,
    position: 'relative',
  },
  segmentLabel: {
    fontSize: 13,
  },
  badge: {
    // Absolutely positioned on the tab's top-right corner so the count
    // never affects the tab's measured width or the centered label.
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1.5,
    justifyContent: 'center',
    minWidth: 18,
    paddingHorizontal: 4,
    paddingVertical: 1,
    position: 'absolute',
    right: 5,
    top: -6,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  inlineError: {
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 16,
    paddingTop: 8,
    textAlign: 'center',
  },
  listContent: {
    gap: 12,
    padding: 16,
  },
  listContentEmpty: {
    flexGrow: 1,
    padding: 16,
  },
  rowCard: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    padding: 14,
  },
  rowMainPressable: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 12,
    minWidth: 0,
  },
  userMeta: {
    flex: 1,
    minWidth: 0,
  },
  userName: {
    fontSize: 15,
    fontWeight: '700',
  },
  userUsername: {
    fontSize: 13,
    marginTop: 2,
  },
  rowActions: {
    flexDirection: 'row',
    gap: 8,
  },
  rowSideColumn: {
    alignItems: 'flex-end',
    gap: 8,
  },
  acceptButton: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  acceptButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  rejectButton: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  rejectButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  cancelButton: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  cancelButtonText: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusChip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
  retryButton: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
  footerLoading: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  skeletonList: {
    gap: 12,
    padding: 16,
  },
  skeletonAvatar: {
    borderRadius: 999,
    height: 48,
    width: 48,
  },
  skeletonMeta: {
    flex: 1,
    gap: 10,
  },
  skeletonBar: {
    borderRadius: 6,
    height: 12,
  },
});
