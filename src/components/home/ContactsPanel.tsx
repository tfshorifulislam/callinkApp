import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useNavBarScrollHandler } from '@/components/shared/navigation/NavBarVisibility';
import { useAuth } from '@/providers/auth-provider';
import { getContacts, searchUsers } from '@/services/api/users.api';
import {
  getMemoryCachedContacts,
  isNetworkError,
  loadCachedContacts,
  runDeduped,
  saveCachedContacts,
} from '@/services/cache/offline-cache';
import type { PublicUser } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { VerifiedSeal } from '@/components/shared/VerifiedSeal';
import { OfflineBanner } from '@/components/shared/OfflineBanner';

type ContactsPanelProps = {
  onSelectUser: (user: PublicUser) => void;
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
        tintColor={Brand.colors.primaryRing}
      />
    </Pressable>
  );
});

export function ContactsPanel({ onSelectUser }: ContactsPanelProps) {
  const theme = useTheme();
  const contactsScrollHandler = useNavBarScrollHandler('contacts');
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  // Tier 1 (RAM) seed; tier 2 (disk) + API revalidation happen in loadContacts.
  const memoryContactsPreview = getMemoryCachedContacts(userId);
  const [query, setQuery] = useState('');
  const [contacts, setContacts] = useState<PublicUser[]>(
    memoryContactsPreview ?? []
  );
  const [results, setResults] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(
    !(memoryContactsPreview && memoryContactsPreview.length > 0)
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const seedFromCache = useCallback(() => {
    if (!userId) return;
    const memory = getMemoryCachedContacts(userId);
    if (memory && memory.length > 0) {
      setContacts((prev) => (prev.length > 0 ? prev : memory));
    }
    void loadCachedContacts(userId).then((list) => {
      if (!isMountedRef.current || list.length === 0) return;
      setContacts((prev) => (prev.length > 0 ? prev : list));
    });
  }, [userId]);

  const loadContacts = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      seedFromCache();
      try {
        const list = await runDeduped(`contacts:list:${userId}`, () =>
          getContacts()
        );
        if (!isMountedRef.current) return;
        setContacts(list);
        setIsOffline(false);
        if (userId) void saveCachedContacts(userId, list);
      } catch (err) {
        if (!isMountedRef.current) return;
        // Keep any cached contacts visible; only an empty list shows the
        // error screen (with Retry) below.
        setIsOffline(isNetworkError(err));
        setError(err instanceof Error ? err.message : 'Failed to load contacts');
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [seedFromCache, userId]
  );

  // Initial load: state is only updated from async callbacks here (RAM
  // already seeded the initial state; loading starts true when empty).
  useEffect(() => {
    let active = true;
    if (userId) {
      void loadCachedContacts(userId).then((list) => {
        if (active && list.length > 0) {
          setContacts((prev) => (prev.length > 0 ? prev : list));
          setLoading(false);
        }
      });
    }
    void runDeduped(`contacts:list:${userId}`, () => getContacts())
      .then((list) => {
        if (!active) return;
        setContacts(list);
        setIsOffline(false);
        if (userId) void saveCachedContacts(userId, list);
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
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }
    const timer = setTimeout(() => {
      void searchUsers(trimmed, 25)
        .then((users) => setResults(users))
        .catch(() => {
          // Clear stale results so the previous query's users are not
          // shown under the new query when the search fails.
          setResults([]);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const sourceList = query.trim() ? results : contacts;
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
        tintColor={Brand.colors.primary}
      />
    ),
    [refreshing, loadContacts]
  );

  const listEmpty = useMemo(
    () => (
      <View style={styles.centered}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>
          {query.trim() ? 'No matching users' : 'No contacts yet'}
        </Text>
        <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
          Search by name or username above to start a conversation.
        </Text>
      </View>
    ),
    [query, theme]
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
          <SymbolView
            name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
            size={16}
            tintColor={theme.textSecondary}
          />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search people by name or @username"
            placeholderTextColor={theme.textSecondary}
            style={[styles.searchInput, { color: theme.text }]}
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8}>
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

      {loading && contacts.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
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
          onScroll={contactsScrollHandler}
          scrollEventThrottle={16}
          refreshControl={refreshControl}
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
  listContent: { gap: 4, padding: 10 },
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
