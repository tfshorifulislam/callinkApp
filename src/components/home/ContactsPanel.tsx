import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { useAppDispatch } from '@/store/hooks';
import { baseApi } from '@/store/api/baseApi';
import { isNetworkError } from '@/services/cache/offline-cache';
import { connectMobileSocket } from '@/services/socket';
import type { PublicUser } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { VerifiedSeal } from '@/components/shared/VerifiedSeal';
import { OfflineBanner } from '@/components/shared/OfflineBanner';
import { ListSkeleton } from '@/components/shared/SkeletonLayouts';

type ContactsPanelProps = {
  onSelectUser: (user: PublicUser) => void;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

type ThemeColors = ReturnType<typeof useTheme>;

const contactKeyExtractor = (item: PublicUser) => item.id;

const ContactRow = memo(function ContactRow({
  item,
  theme,
  onSelectUser,
}: {
  item: PublicUser;
  theme: ThemeColors;
  onSelectUser: (user: PublicUser) => void;
}) {
  return (
    <Pressable
      onPress={() => onSelectUser(item)}
      style={({ pressed }) => [
        styles.row,
        { borderColor: theme.border },
        pressed && { backgroundColor: theme.backgroundElement },
      ]}>
      <AvatarBadge uri={item.avatarUrl} name={item.name} size={44} online={item.online} />
      <View style={styles.meta}>
        <View style={styles.nameRow}>
          <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
            {item.name}
          </Text>
          {item.isVerified ? <VerifiedSeal size={15} /> : null}
        </View>
        <Text numberOfLines={1} style={[styles.username, { color: theme.textSecondary }]}>
          @{item.username}
        </Text>
      </View>
      <SymbolView
        name={{ ios: 'bubble.left.fill', android: 'chat', web: 'chat' }}
        size={18}
        tintColor={theme.primaryRing}
      />
    </Pressable>
  );
});

export function ContactsPanel({ onSelectUser, onScroll }: ContactsPanelProps) {
  const theme = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const dispatch = useAppDispatch();
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [contacts, setContacts] = useState<PublicUser[]>([]);
  const [results, setResults] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const isMountedRef = useRef(true);
  const inFlightQueryRef = useRef<string | null>(null);
  const searchSeqRef = useRef(0);
  const lastLoadedAtRef = useRef(0);
  const hadDisconnectRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Cache reads removed — contacts load fresh from the API on mount and
  // on refresh. The OfflineBanner indicates connectivity.

  const loadContacts = useCallback(
    async (isRefresh = false) => {
      lastLoadedAtRef.current = Date.now();
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const list = await dispatch(baseApi.endpoints.getContacts.initiate()).unwrap();
        if (!isMountedRef.current) return;
        setContacts(list);
        setIsOffline(false);
      } catch (err) {
        if (!isMountedRef.current) return;
        setIsOffline(isNetworkError(err));
        setError(err instanceof Error ? err.message : 'Failed to load contacts');
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  // Initial load: contacts load fresh from the API.
  useEffect(() => {
    let active = true;
    void dispatch(baseApi.endpoints.getContacts.initiate()).unwrap()
      .then((list) => {
        if (!active) return;
        setContacts(list);
        setIsOffline(false);
      })
      .catch((err) => {
        if (!active) return;
        setIsOffline(isNetworkError(err));
        setError(err instanceof Error ? err.message : 'Failed to load contacts');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    let activeSocket: Awaited<ReturnType<typeof connectMobileSocket>> = null;

    const handleConnect = () => {
      if (!active) return;
      const needsRefresh =
        hadDisconnectRef.current ||
        Date.now() - lastLoadedAtRef.current >= 10_000;
      if (!needsRefresh) return;
      hadDisconnectRef.current = false;
      void loadContacts(true);
    };

    const handleDisconnect = () => {
      if (!active) return;
      hadDisconnectRef.current = true;
    };

    void connectMobileSocket().then((sock) => {
      if (!sock || !active) return;
      activeSocket = sock;
      sock.on("connect", handleConnect);
      sock.on("disconnect", handleDisconnect);
    });

    return () => {
      active = false;
      if (activeSocket) {
        activeSocket.off("connect", handleConnect);
        activeSocket.off("disconnect", handleDisconnect);
      }
    };
  }, [userId, loadContacts]);

  // Auto-retry when the app returns to foreground while offline.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && isOffline) {
        void loadContacts();
      }
    });
    return () => sub.remove();
  }, [isOffline, loadContacts]);

  const handleClearSearch = useCallback(() => {
    setQuery('');
    setSubmittedQuery('');
    setResults([]);
    setSearchError(null);
    setSearching(false);
    inFlightQueryRef.current = null;
    searchSeqRef.current += 1;
  }, []);

  const handleQueryChange = useCallback(
    (text: string) => {
      setQuery(text);
      if (!text.trim()) {
        setSubmittedQuery('');
        setResults([]);
        setSearchError(null);
        setSearching(false);
        inFlightQueryRef.current = null;
        searchSeqRef.current += 1;
      }
    },
    [],
  );

  const handleSearchSubmit = useCallback(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    if (inFlightQueryRef.current === trimmed) return;

    const seq = ++searchSeqRef.current;
    inFlightQueryRef.current = trimmed;
    setSubmittedQuery(trimmed);
    setSearching(true);
    setSearchError(null);

    void dispatch(
      baseApi.endpoints.searchUsers.initiate({ query: trimmed, limit: 25 }),
    )
      .unwrap()
      .then((users) => {
        if (!isMountedRef.current || seq !== searchSeqRef.current) return;
        setResults(users);
      })
      .catch((err) => {
        if (!isMountedRef.current || seq !== searchSeqRef.current) return;
        setResults([]);
        setIsOffline(isNetworkError(err));
        setSearchError(
          err instanceof Error ? err.message : 'Failed to search contacts',
        );
      })
      .finally(() => {
        if (inFlightQueryRef.current === trimmed) {
          inFlightQueryRef.current = null;
        }
        if (isMountedRef.current && seq === searchSeqRef.current) {
          setSearching(false);
        }
      });
  }, [dispatch, query]);

  const sourceList = submittedQuery ? results : contacts;
  // The contacts/search endpoints can return the same user more than once
  // (and occasionally entries without a usable id). Deduplicate by unique
  // id — keeping the first occurrence — so FlatList keys stay unique.
  // Memoized: previously rebuilt on every render, including each keystroke
  // in the search box, which handed FlatList a new data array every time.
  const listData = useMemo(() => {
    const seenContactIds = new Set<string>();
    return (Array.isArray(sourceList) ? sourceList : []).filter((item) => {
      if (!item?.id || typeof item.id !== 'string' || seenContactIds.has(item.id)) {
        return false;
      }
      seenContactIds.add(item.id);
      return true;
    });
  }, [sourceList]);

  const renderContactItem = useCallback(
    ({ item }: { item: PublicUser }) => (
      <ContactRow item={item} theme={theme} onSelectUser={onSelectUser} />
    ),
    [theme, onSelectUser]
  );

  const refreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={() => void loadContacts(true)}
        tintColor={theme.primary}
      />
    ),
    [refreshing, loadContacts, theme.primary]
  );

  const listEmpty = useMemo(
    () => (
      <View style={styles.centered}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>
          {submittedQuery ? 'No matching users' : 'No contacts yet'}
        </Text>
        <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
          Search by name or username above to start a conversation.
        </Text>
      </View>
    ),
    [submittedQuery, theme]
  );

  return (
    <View style={styles.container}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>Contacts</Text>
        <View
          style={[
            styles.searchBox,
            { backgroundColor: theme.backgroundElement, borderColor: theme.border },
          ]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Search contacts"
            onPress={handleSearchSubmit}
            hitSlop={8}>
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              size={16}
              tintColor={theme.textSecondary}
            />
          </Pressable>
          <TextInput
            value={query}
            onChangeText={handleQueryChange}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="search"
            placeholder="Search people by name or @username"
            placeholderTextColor={theme.textSecondary}
            style={[styles.searchInput, { color: theme.text }]}
          />
          {query ? (
            <Pressable onPress={handleClearSearch} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                size={16}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      <OfflineBanner visible={isOffline} />

      {(loading && contacts.length === 0) || (searching && results.length === 0) ? (
        <ListSkeleton count={7} showAvatar />
      ) : submittedQuery && searchError && results.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.error }]}>{searchError}</Text>
          <Pressable
            onPress={handleSearchSubmit}
            style={[styles.retryBtn, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : error && contacts.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.error }]}>{error}</Text>
          <Pressable
            onPress={() => void loadContacts()}
            style={[styles.retryBtn, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={listData}
          keyExtractor={contactKeyExtractor}
          contentContainerStyle={styles.listContent}
          initialNumToRender={10}
          windowSize={7}
          maxToRenderPerBatch={6}
          removeClippedSubviews={Platform.OS === 'android'}
          refreshControl={refreshControl}
          onScroll={onScroll}
          scrollEventThrottle={16}
          ListEmptyComponent={listEmpty}
          renderItem={renderContactItem}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  title: { fontSize: 20, fontWeight: '700' },
  searchBox: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  listContent: { gap: 4, padding: 10, paddingBottom: 72 },
  emptyTitle: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 13, textAlign: 'center' },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: { fontSize: 13, fontWeight: '600' },
  row: {
    alignItems: 'center',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  meta: { flex: 1, minWidth: 0 },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  name: { flexShrink: 1, fontSize: 15, fontWeight: '600' },
  username: { fontSize: 12 },
});
