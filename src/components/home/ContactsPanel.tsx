import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { getContacts, searchUsers } from '@/services/api/users.api';
import type { PublicUser } from '@/types/chat';
import { AvatarBadge } from './AvatarBadge';

type ContactsPanelProps = {
  onSelectUser: (user: PublicUser) => void;
};

export function ContactsPanel({ onSelectUser }: ContactsPanelProps) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [contacts, setContacts] = useState<PublicUser[]>([]);
  const [results, setResults] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadContacts = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const list = await getContacts();
      setContacts(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load contacts');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getContacts()
      .then((list) => {
        if (active) setContacts(list);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to load contacts');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }
    const timer = setTimeout(() => {
      void searchUsers(trimmed, 25)
        .then((users) => setResults(users))
        .catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const sourceList = query.trim() ? results : contacts;
  // The contacts/search endpoints can return the same user more than once
  // (and occasionally entries without a usable id). Deduplicate by unique
  // id — keeping the first occurrence — so FlatList keys stay unique.
  const seenContactIds = new Set<string>();
  const listData = (Array.isArray(sourceList) ? sourceList : []).filter(
    (item) => {
      if (!item?.id || typeof item.id !== 'string' || seenContactIds.has(item.id)) {
        return false;
      }
      seenContactIds.add(item.id);
      return true;
    }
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
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadContacts(true)}
              tintColor={Brand.colors.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                {query.trim() ? 'No matching users' : 'No contacts yet'}
              </Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Search by name or username above to start a conversation.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => onSelectUser(item)}
              style={({ pressed }) => [
                styles.row,
                { borderColor: theme.border },
                pressed && { backgroundColor: theme.backgroundElement },
              ]}>
              <AvatarBadge uri={item.avatarUrl} name={item.name} size={44} online={item.online} />
              <View style={styles.meta}>
                <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
                  {item.name}
                </Text>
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
          )}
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
  name: { fontSize: 15, fontWeight: '600' },
  username: { fontSize: 12 },
});
