import { SymbolView } from 'expo-symbols';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/home/AvatarBadge';
import { OfflineBanner } from '@/components/home/OfflineBanner';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { createConversation } from '@/services/api/conversations.api';
import {
  acceptMutualRequest,
  cancelMutualRequest,
  getIncomingMutualRequests,
  getOutgoingMutualRequests,
  rejectMutualRequest,
  type MutualRequest,
  type MutualUser,
} from '@/services/api/friendships.api';
import {
  getMemoryCachedMutualList,
  isNetworkError,
  loadCachedMutualList,
  runDeduped,
  saveCachedMutualList,
  type CachedListPage,
} from '@/services/cache/offline-cache';

const PAGE_LIMIT = 20;

type TabKey = 'incoming' | 'outgoing';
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

export default function MutualScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  const [activeTab, setActiveTab] = useState<TabKey>('incoming');
  const [incoming, setIncoming] = useState<ListState<MutualRequest>>(() =>
    initialListState<MutualRequest>()
  );
  const [outgoing, setOutgoing] = useState<ListState<MutualRequest>>(() =>
    initialListState<MutualRequest>()
  );
  const [isOffline, setIsOffline] = useState(false);
  const [actingIds, setActingIds] = useState<ReadonlySet<string>>(new Set());

  const activeTabRef = useRef<TabKey>('incoming');
  const loadSeqRefs = useRef<Record<TabKey, number>>({
    incoming: 0,
    outgoing: 0,
  });
  const openingChatRef = useRef(false);

  const setters: Record<TabKey, AnySetter> = {
    incoming: setIncoming as unknown as AnySetter,
    outgoing: setOutgoing as unknown as AnySetter,
  };

  const loadTab = useCallback(async (tab: TabKey, page: number, mode: LoadMode) => {
    const seq = ++loadSeqRefs.current[tab];
    const setState = setters[tab];

    setState((prev) => ({
      ...prev,
      loading: mode === 'initial' || (mode === 'refresh' && !prev.loaded),
      refreshing: mode === 'refresh' && prev.loaded,
      loadingMore: mode === 'more',
      error: null,
    }));

    // Cache-first (SWR): seed page 1 from RAM, then disk, without
    // overwriting fresher already-displayed items; the API call below
    // always revalidates and replaces on success.
    if (page === 1 && userId) {
      const applyCached = (cached: CachedListPage<MutualRequest> | null) => {
        if (!cached || cached.items.length === 0) return;
        if (seq !== loadSeqRefs.current[tab]) return;
        setState((prev) =>
          prev.items.length > 0
            ? prev
            : {
                ...prev,
                items: cached.items,
                page: cached.page,
                totalPages: cached.totalPages,
                total: cached.total,
                loaded: true,
                error: null,
              }
        );
      };
      applyCached(getMemoryCachedMutualList<MutualRequest>(userId, tab));
      void loadCachedMutualList<MutualRequest>(userId, tab).then(applyCached);
    }

    try {
      const result =
        tab === 'incoming'
          ? await runDeduped(
              `mutual:${userId}:${tab}:${page}:${PAGE_LIMIT}`,
              () => getIncomingMutualRequests(page, PAGE_LIMIT)
            )
          : await runDeduped(
              `mutual:${userId}:${tab}:${page}:${PAGE_LIMIT}`,
              () => getOutgoingMutualRequests(page, PAGE_LIMIT)
            );
      if (seq !== loadSeqRefs.current[tab]) return;

      setIsOffline(false);
      if (page === 1 && mode !== 'more' && userId) {
        void saveCachedMutualList<MutualRequest>(userId, tab, {
          items: result.items,
          page: result.pagination.page,
          totalPages: result.pagination.totalPages,
          total: result.pagination.total,
        });
      }
      setState((prev) => {
        const keyOf = (item: MutualRequest) => item.requestId;
        return {
          ...prev,
          items:
            mode === 'more'
              ? dedupeByKey([...prev.items, ...result.items], keyOf)
              : dedupeByKey(result.items, keyOf),
          page: result.pagination.page,
          totalPages: result.pagination.totalPages,
          total: result.pagination.total,
          loading: false,
          refreshing: false,
          loadingMore: false,
          error: null,
          loaded: true,
        };
      });
    } catch (err) {
      if (seq !== loadSeqRefs.current[tab]) return;
      setIsOffline(isNetworkError(err));
      setState((prev) => ({
        ...prev,
        loading: false,
        refreshing: false,
        loadingMore: false,
        loaded: true,
        error:
          err instanceof Error ? err.message : 'Could not load mutuals. Please try again.',
      }));
    }
    // setters is rebuilt per render from stable state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const activeState: AnyListState =
    activeTab === 'incoming' ? incoming : outgoing;

  // Hardware back goes straight to Status Home (never Messages, never
  // exits). Registered only while this screen is focused so it cannot
  // fight the home screen's own back handling underneath the stack.
  const goToStatusHome = useCallback(() => {
    router.navigate({
      pathname: '/',
      params: { homeTab: 'status', homeTabAt: String(Date.now()) },
    } as never);
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        goToStatusHome();
        return true;
      });
      return () => sub.remove();
    }, [goToStatusHome])
  );

  useFocusEffect(
    useCallback(() => {
      void loadTab(activeTabRef.current, 1, 'refresh');
    }, [loadTab])
  );

  const handleTabPress = useCallback(
    (tab: TabKey) => {
      setActiveTab(tab);
      activeTabRef.current = tab;
      void loadTab(tab, 1, 'refresh');
    },
    [loadTab]
  );

  const withActing = useCallback(
    async (id: string, task: () => Promise<void>): Promise<boolean> => {
      if (actingIds.has(id)) return false;
      setActingIds((prev) => new Set(prev).add(id));
      try {
        await task();
        return true;
      } catch (err) {
        if (isNetworkError(err)) setIsOffline(true);
        Alert.alert(
          'Mutual',
          err instanceof Error ? err.message : 'Something went wrong. Please try again.'
        );
        return false;
      } finally {
        setActingIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [actingIds]
  );

  // Keep the page-1 cache coherent after a successful mutation; the next
  // focus/API refresh reconciles it with the server regardless.
  const persistMutualCache = (tab: TabKey, state: ListState<MutualRequest>) => {
    if (!userId) return;
    void saveCachedMutualList<MutualRequest>(userId, tab, {
      items: state.items,
      page: state.page,
      totalPages: state.totalPages,
      total: state.total,
    });
  };

  const handleAccept = (request: MutualRequest) => {
    void withActing(request.requestId, async () => {
      await acceptMutualRequest(request.requestId);
      const nextItems = incoming.items.filter(
        (item) => item.requestId !== request.requestId
      );
      const nextTotal = Math.max(0, incoming.total - 1);
      setIncoming((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.requestId !== request.requestId),
        total: Math.max(0, prev.total - 1),
      }));
      persistMutualCache('incoming', {
        ...incoming,
        items: nextItems,
        total: nextTotal,
      });
    });
  };

  const handleReject = (request: MutualRequest) => {
    void withActing(request.requestId, async () => {
      await rejectMutualRequest(request.requestId);
      const nextItems = incoming.items.filter(
        (item) => item.requestId !== request.requestId
      );
      const nextTotal = Math.max(0, incoming.total - 1);
      setIncoming((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.requestId !== request.requestId),
        total: Math.max(0, prev.total - 1),
      }));
      persistMutualCache('incoming', {
        ...incoming,
        items: nextItems,
        total: nextTotal,
      });
    });
  };

  const handleCancel = (request: MutualRequest) => {
    void withActing(request.requestId, async () => {
      await cancelMutualRequest(request.requestId);
      const nextItems = outgoing.items.filter(
        (item) => item.requestId !== request.requestId
      );
      const nextTotal = Math.max(0, outgoing.total - 1);
      setOutgoing((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.requestId !== request.requestId),
        total: Math.max(0, prev.total - 1),
      }));
      persistMutualCache('outgoing', {
        ...outgoing,
        items: nextItems,
        total: nextTotal,
      });
    });
  };

  const openUserChat = (user: MutualUser) => {
    if (openingChatRef.current) return;
    openingChatRef.current = true;
    void (async () => {
      try {
        const { conversation } = await createConversation({
          participantId: user.id,
        });
        router.push(`/(app)/chat/${conversation.id}` as never);
      } catch (err) {
        Alert.alert(
          'Mutual',
          err instanceof Error ? err.message : 'Could not open chat. Please try again.'
        );
      } finally {
        openingChatRef.current = false;
      }
    })();
  };

  const handleLoadMore = () => {
    const state = activeState;
    if (state.loading || state.refreshing || state.loadingMore) return;
    if (state.page >= state.totalPages) return;
    void loadTab(activeTab, state.page + 1, 'more');
  };

  const renderUserMeta = (user: MutualUser) => (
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

  const renderIncomingItem = ({ item }: { item: MutualRequest }) => {
    const acting = actingIds.has(item.requestId);
    return (
      <View
        style={[
          styles.rowCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}>
        <Pressable
          accessibilityLabel={`Open chat with ${item.user.name}`}
          onPress={() => openUserChat(item.user)}
          style={styles.rowMainPressable}>
          <AvatarBadge uri={item.user.avatarUrl} name={item.user.name} size={48} />
          {renderUserMeta(item.user)}
        </Pressable>
        <View style={styles.rowActions}>
          <Pressable
            accessibilityLabel={`Reject request from ${item.user.name}`}
            disabled={acting}
            onPress={() => handleReject(item)}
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
            onPress={() => handleAccept(item)}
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
  };

  const renderOutgoingItem = ({ item }: { item: MutualRequest }) => {
    const acting = actingIds.has(item.requestId);
    return (
      <View
        style={[
          styles.rowCard,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}>
        <Pressable
          accessibilityLabel={`Open chat with ${item.user.name}`}
          onPress={() => openUserChat(item.user)}
          style={styles.rowMainPressable}>
          <AvatarBadge uri={item.user.avatarUrl} name={item.user.name} size={48} />
          {renderUserMeta(item.user)}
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
            onPress={() => handleCancel(item)}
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
    { key: 'outgoing', label: 'Mutual Sends' },
  ];

  const emptyText =
    activeTab === 'incoming'
      ? 'No mutual requests yet'
      : 'No pending requests';

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={() => goToStatusHome()}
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

      {activeState.error && activeState.items.length > 0 ? (
        <Text style={[styles.inlineError, { color: theme.error }]}>
          {activeState.error}
        </Text>
      ) : null}

      {activeState.loading && activeState.items.length === 0 ? (
        renderSkeleton()
      ) : activeState.error && activeState.items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            Couldn&apos;t load mutuals
          </Text>
          <Text
            style={[styles.emptySub, { color: theme.textSecondary }]}>
            {activeState.error}
          </Text>
          <Pressable
            onPress={() => void loadTab(activeTab, 1, 'refresh')}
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
        <FlatList<MutualRequest>
          data={activeTab === 'incoming' ? incoming.items : outgoing.items}
          keyExtractor={(item) => item.requestId}
          renderItem={({ item }) => {
            if (activeTab === 'incoming') {
              return renderIncomingItem({ item });
            }
            return renderOutgoingItem({ item });
          }}
          contentContainerStyle={
            activeState.items.length === 0
              ? styles.listContentEmpty
              : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={activeState.refreshing}
              onRefresh={() => void loadTab(activeTab, 1, 'refresh')}
              tintColor={Brand.colors.primary}
            />
          }
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                {emptyText}
              </Text>
            </View>
          }
          ListFooterComponent={
            activeState.loadingMore ? (
              <View style={styles.footerLoading}>
                <ActivityIndicator color={Brand.colors.primary} />
              </View>
            ) : undefined
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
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
  },
  segmentLabel: {
    fontSize: 13,
  },
  badge: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1.5,
    justifyContent: 'center',
    marginLeft: 6,
    minWidth: 20,
    paddingHorizontal: 5,
    paddingVertical: 1,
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
