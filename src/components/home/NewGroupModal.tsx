import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { createGroup } from '@/services/api/conversations.api';
import { useAppDispatch } from '@/store/hooks';
import { baseApi } from '@/store/api/baseApi';
import type { Chat, PublicUser } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';

type NewGroupModalProps = {
  visible: boolean;
  onClose: () => void;
  onCreated: (group: Chat) => void;
};

export function NewGroupModal({ visible, onClose, onCreated }: NewGroupModalProps) {
  const theme = useTheme();
  const dispatch = useAppDispatch();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [query, setQuery] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [contacts, setContacts] = useState<PublicUser[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const [creating, setCreating] = useState(false);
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

  const toggleUser = (userId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const handleCreate = async () => {
    if (!name.trim() || selectedIds.size === 0 || creating) return;
    setCreating(true);
    try {
      const group = await createGroup({
        name: name.trim(),
        description: description.trim() || undefined,
        memberIds: Array.from(selectedIds),
      });
      setName('');
      setDescription('');
      setQuery('');
      setSelectedIds(new Set());
      onCreated(group);
    } catch (err) {
      Alert.alert(
        'Could not create group',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setCreating(false);
    }
  };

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
            <Text style={[styles.title, { color: theme.text }]}>New Group</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Group name"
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

          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Description (optional)"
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

          <TextInput
            value={query}
            onChangeText={handleQueryChange}
            onSubmitEditing={handleSearchSubmit}
            returnKeyType="search"
            placeholder="Add members by name or @username"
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
            <ActivityIndicator color={Brand.colors.primary} style={{ marginVertical: 16 }} />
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
                onPress={() => setRetryNonce((n) => n + 1)}
                hitSlop={8}
                style={styles.retryBtn}>
                <Text style={[styles.retryText, { color: theme.primary }]}>
                  Retry
                </Text>
              </Pressable>
            </View>
          ) : (
            <FlatList
              data={users}
              keyExtractor={(u) => u.id}
              windowSize={7}
              maxToRenderPerBatch={6}
              removeClippedSubviews={Platform.OS === 'android'}
              style={styles.list}
              renderItem={({ item }) => {
                const selected = selectedIds.has(item.id);
                return (
                  <Pressable
                    onPress={() => toggleUser(item.id)}
                    style={[
                      styles.row,
                      selected && { backgroundColor: theme.brandSoft },
                    ]}>
                    <AvatarBadge uri={item.avatarUrl} name={item.name} size={36} />
                    <View style={styles.meta}>
                      <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
                        {item.name}
                      </Text>
                      <Text numberOfLines={1} style={[styles.sub, { color: theme.textSecondary }]}>
                        @{item.username}
                      </Text>
                    </View>
                    <SymbolView
                      name={{
                        ios: selected ? 'checkmark.circle.fill' : 'circle',
                        android: selected ? 'check_circle' : 'radio_button_unchecked',
                        web: selected ? 'check_circle' : 'radio_button_unchecked',
                      }}
                      size={20}
                      tintColor={selected ? Brand.colors.primaryRing : theme.textSecondary}
                    />
                  </Pressable>
                );
              }}
            />
          )}

          <Pressable
            disabled={!name.trim() || selectedIds.size === 0 || creating}
            onPress={() => void handleCreate()}
            style={[
              styles.createBtn,
              {
                backgroundColor: Brand.colors.primary,
                opacity: !name.trim() || selectedIds.size === 0 || creating ? 0.5 : 1,
              },
            ]}>
            <Text
              style={[
                styles.createBtnText,
                { color: theme.primaryForeground },
              ]}>
              {creating
                ? 'Creating…'
                : `Create Group (${selectedIds.size} selected)`}
            </Text>
          </Pressable>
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
    gap: 10,
    maxHeight: '85%',
    padding: 16,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: { fontSize: 18, fontWeight: '700' },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14,
    height: 42,
    paddingHorizontal: 12,
  },
  list: { maxHeight: 240 },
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
  createBtn: {
    alignItems: 'center',
    borderRadius: 12,
    paddingVertical: 12,
  },
  createBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
