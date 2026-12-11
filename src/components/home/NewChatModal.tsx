import { SymbolView } from 'expo-symbols';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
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
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) return;
    const trimmed = query.trim();
    const timer = setTimeout(() => {
      setLoading(true);
      const req = trimmed ? searchUsers(trimmed, 25) : getContacts();
      void req
        .then((res) => setUsers(res))
        .catch(() => setUsers([]))
        .finally(() => setLoading(false));
    }, 220);
    return () => clearTimeout(timer);
  }, [query, visible]);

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
              tintColor={Brand.colors.primaryForeground}
            />
            <Text style={styles.groupShortcutText}>Create a New Group</Text>
          </Pressable>

          <TextInput
            value={query}
            onChangeText={setQuery}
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
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.5)',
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
    color: Brand.colors.primaryForeground,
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
