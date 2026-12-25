import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { Colors } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAppDispatch } from '@/store/hooks';
import { baseApi } from '@/store/api/baseApi';
import type { PublicUser } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';

type NewChatModalProps = {
  visible: boolean;
  onClose: () => void;
  onSelectUser: (user: PublicUser) => Promise<void>;
  onSwitchToNewGroup: () => void;
};

export function NewChatModal({
  visible,
  onClose,
  onSelectUser,
  onSwitchToNewGroup,
}: NewChatModalProps) {
  const theme = useTheme();
  const dispatch = useAppDispatch();
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [contacts, setContacts] = useState<PublicUser[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const inFlightQueryRef = useRef<string | null>(null);
  const searchSeqRef = useRef(0);
  const submittedQueryRef = useRef('');

  useEffect(() => {
    submittedQueryRef.current = submittedQuery;
  }, [submittedQuery]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setLoading(true);
      setLoadError(false);
      void dispatch(baseApi.endpoints.getContacts.initiate())
        .unwrap()
        .then((res) => {
          if (!active) return;
          setContacts(res);
          if (!submittedQueryRef.current) {
            setUsers(res);
          }
        })
        .catch(() => {
          if (!active) return;
          if (!submittedQueryRef.current) {
            setUsers([]);
            setLoadError(true);
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [visible, retryNonce, dispatch]);

  const handleQueryChange = useCallback(
    (text: string) => {
      setQuery(text);
      if (!text.trim()) {
        setSubmittedQuery('');
        setUsers(contacts);
        setLoadError(false);
        setLoading(false);
        inFlightQueryRef.current = null;
        searchSeqRef.current += 1;
      }
    },
    [contacts],
  );

  const handleSearchSubmit = useCallback(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    if (inFlightQueryRef.current === trimmed) return;

    const seq = ++searchSeqRef.current;
    inFlightQueryRef.current = trimmed;
    setSubmittedQuery(trimmed);
    setLoading(true);
    setLoadError(false);

    void dispatch(
      baseApi.endpoints.searchUsers.initiate({ query: trimmed, limit: 25 }),
    )
      .unwrap()
      .then((res) => {
        if (seq !== searchSeqRef.current) return;
        setUsers(res);
      })
      .catch(() => {
        if (seq !== searchSeqRef.current) return;
        setUsers([]);
        setLoadError(true);
      })
      .finally(() => {
        if (inFlightQueryRef.current === trimmed) {
          inFlightQueryRef.current = null;
        }
        if (seq === searchSeqRef.current) {
          setLoading(false);
        }
      });
  }, [dispatch, query]);

  // The contacts/search endpoints can return the same user more than once
  // (and occasionally entries without a usable id). Deduplicate by unique
  // id — keeping the first occurrence — so FlatList keys stay unique.
  const seenUserIds = new Set<string>();
  const dedupedUsers = (Array.isArray(users) ? users : []).filter((u) => {
    if (!u?.id || typeof u.id !== 'string' || seenUserIds.has(u.id)) {
      return false;
    }
    seenUserIds.add(u.id);
    return true;
  });

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>New Chat</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          <Pressable
            onPress={() => {
              onClose();
              onSwitchToNewGroup();
            }}
            style={({ pressed }) => [
              styles.groupShortcut,
              {
                backgroundColor: Brand.colors.primary,
                borderColor: Brand.colors.primaryRing,
              },
              pressed && { opacity: 0.85 },
            ]}>
            <SymbolView
              name={{ ios: 'person.3.fill', android: 'groups', web: 'groups' }}
              size={18}
              tintColor={theme.primaryForeground}
            />
            <Text
              style={[
                styles.groupShortcutText,
                { color: theme.primaryForeground },
              ]}>
              Create a New Group
            </Text>
          </Pressable>

          <TextInput
            value={query}
            onChangeText={handleQueryChange}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="search"
            placeholder="Search by name or @username"
            placeholderTextColor={theme.textSecondary}
            style={[
              styles.input,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
                color: theme.text,
              },
            ]}
          />

          {loading ? (
            <ActivityIndicator color={Brand.colors.primary} style={{ marginVertical: 20 }} />
          ) : loadError ? (
            <View style={styles.stateWrap}>
              <Text style={[styles.empty, { color: theme.error }]}>
                Could not load users.
              </Text>
              <Text style={[styles.stateSub, { color: theme.textSecondary }]}>
                Check your connection and try again.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Retry loading users"
                onPress={() => {
                  if (submittedQuery) {
                    handleSearchSubmit();
                  } else {
                    setRetryNonce((n) => n + 1);
                  }
                }}
                hitSlop={8}
                style={styles.retryBtn}>
                <Text style={[styles.retryText, { color: theme.primary }]}>
                  Retry
                </Text>
              </Pressable>
            </View>
          ) : (
            <FlatList
              data={dedupedUsers}
              keyExtractor={(u) => u.id}
              windowSize={7}
              maxToRenderPerBatch={6}
              removeClippedSubviews={Platform.OS === 'android'}
              style={styles.list}
              ListEmptyComponent={
                <Text style={[styles.empty, { color: theme.textSecondary }]}>
                  No users found.
                </Text>
              }
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => void onSelectUser(item)}
                  style={({ pressed }) => [
                    styles.row,
                    pressed && { backgroundColor: theme.backgroundElement },
                  ]}>
                  <AvatarBadge uri={item.avatarUrl} name={item.name} size={40} online={item.online} />
                  <View style={styles.meta}>
                    <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
                      {item.name}
                    </Text>
                    <Text numberOfLines={1} style={[styles.sub, { color: theme.textSecondary }]}>
                      @{item.username}
                    </Text>
                  </View>
                </Pressable>
              )}
            />
          )}
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: Colors.light.mediaOverlayBg,
    flex: 1,
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    gap: 12,
    maxHeight: '80%',
    padding: 16,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: { fontSize: 18, fontWeight: '700' },
  groupShortcut: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  groupShortcutText: {
    fontSize: 14,
    fontWeight: '700',
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14,
    height: 42,
    paddingHorizontal: 12,
  },
  list: { maxHeight: 320 },
  empty: { padding: 20, textAlign: 'center' },
  stateWrap: { alignItems: 'center', paddingVertical: 8 },
  stateSub: { fontSize: 13, textAlign: 'center' },
  retryBtn: { paddingHorizontal: 16, paddingVertical: 10 },
  retryText: { fontSize: 14, fontWeight: '700' },
  row: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  meta: { flex: 1 },
  name: { fontSize: 14, fontWeight: '600' },
  sub: { fontSize: 12 },
});
