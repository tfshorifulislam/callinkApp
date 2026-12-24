import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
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
import { useTheme } from '@/hooks/use-theme';
import { shareStatus } from '@/services/api/statuses.api';
import type { Chat, StatusItem } from '@/types/chat';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';

type ShareStatusModalProps = {
  visible: boolean;
  status: StatusItem | null;
  chats: Chat[];
  onClose: () => void;
  sparkId?: string;
  onShareSpark?: (conversationIds: string[]) => Promise<void>;
};

export function ShareStatusModal({
  visible,
  status,
  chats,
  onClose,
  sparkId,
  onShareSpark,
}: ShareStatusModalProps) {
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState(false);

  const filteredChats = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chats.filter((c) => {
      if (c.archived) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q)
      );
    });
  }, [chats, query]);

  const toggleChat = (chatId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(chatId)) next.delete(chatId);
      else next.add(chatId);
      return next;
    });
  };

  const handleClose = () => {
    setQuery('');
    setSelectedIds(new Set());
    onClose();
  };

  const handleShare = async () => {
    if (!status || selectedIds.size === 0 || sharing) return;
    setSharing(true);
    try {
      const targetIds = Array.from(selectedIds);
      if (sparkId && onShareSpark) {
        await onShareSpark(targetIds);
      } else {
        await shareStatus(status.id, targetIds);
        Alert.alert('Shared', 'Status shared to selected conversations.');
      }
      handleClose();
    } catch (err) {
      Alert.alert(
        'Share failed',
        err instanceof Error ? err.message : 'Could not share Status.'
      );
    } finally {
      setSharing(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <View style={styles.backdrop}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>Share Status</Text>
            <Pressable onPress={handleClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search conversations..."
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

          <FlatList
            data={filteredChats}
            keyExtractor={(c) => c.id}
            windowSize={7}
            maxToRenderPerBatch={6}
            removeClippedSubviews={Platform.OS === 'android'}
            style={styles.list}
            ListEmptyComponent={
              <Text style={[styles.empty, { color: theme.textSecondary }]}>
                No conversations available.
              </Text>
            }
            renderItem={({ item }) => {
              const selected = selectedIds.has(item.id);
              return (
                <Pressable
                  onPress={() => toggleChat(item.id)}
                  style={[
                    styles.row,
                    selected && { backgroundColor: theme.brandSoft },
                  ]}>
                  <AvatarBadge
                    uri={item.avatar ?? item.participant?.avatarUrl ?? null}
                    name={item.name}
                    size={38}
                    isGroup={item.type === 'group'}
                  />
                  <View style={styles.meta}>
                    <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
                      {item.name}
                    </Text>
                    <Text numberOfLines={1} style={[styles.sub, { color: theme.textSecondary }]}>
                      {item.type === 'group' ? `${item.memberCount} members` : `@${item.username}`}
                    </Text>
                  </View>
                  <SymbolView
                    name={{
                      ios: selected ? 'checkmark.circle.fill' : 'circle',
                      android: selected ? 'check_circle' : 'radio_button_unchecked',
                      web: selected ? 'check_circle' : 'radio_button_unchecked',
                    }}
                    size={22}
                    tintColor={selected ? Brand.colors.primaryRing : theme.textSecondary}
                  />
                </Pressable>
              );
            }}
          />

          <Pressable
            disabled={selectedIds.size === 0 || sharing}
            onPress={() => void handleShare()}
            style={[
              styles.sendBtn,
              {
                backgroundColor: Brand.colors.primary,
                opacity: selectedIds.size === 0 || sharing ? 0.5 : 1,
              },
            ]}>
            {sharing ? (
              <ActivityIndicator color={theme.primaryForeground} size="small" />
            ) : (
              <Text style={[styles.sendText, { color: theme.primaryForeground }]}>
                Share{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
              </Text>
            )}
          </Pressable>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.55)',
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
  input: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14,
    height: 42,
    paddingHorizontal: 12,
  },
  list: { maxHeight: 300 },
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
  sendBtn: {
    alignItems: 'center',
    borderRadius: 12,
    height: 44,
    justifyContent: 'center',
  },
  sendText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
