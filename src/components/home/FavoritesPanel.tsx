import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { getStarredMessages, unstarMessage } from '@/services/api/messages.api';
import type { Chat, Message } from '@/types/chat';
import { ConversationRow } from './ConversationRow';

type FavoritesPanelProps = {
  pinnedChats: Chat[];
  onOpenChat: (chat: Chat) => void;
  onOpenChatById: (conversationId: string) => void;
  onOpenMenu: (chat: Chat) => void;
  /** Hide the panel's own "Favorites" header when embedded in the Chat screen. */
  hideHeader?: boolean;
};

export function FavoritesPanel({
  pinnedChats,
  onOpenChat,
  onOpenChatById,
  onOpenMenu,
  hideHeader = false,
}: FavoritesPanelProps) {
  const theme = useTheme();
  const [starred, setStarred] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadStarred = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const items = await getStarredMessages();
      setStarred(items);
    } catch {
      // Non-fatal if user has no starred messages
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getStarredMessages()
      .then((items) => {
        if (active) setStarred(items);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleUnstar = async (messageId: string) => {
    setStarred((prev) => prev.filter((m) => m.id !== messageId));
    try {
      await unstarMessage(messageId);
    } catch {
      void loadStarred(true);
    }
  };

  return (
    <View style={styles.container}>
      {!hideHeader ? (
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>Favorites</Text>
        </View>
      ) : null}

      <FlatList
        data={starred}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadStarred(true)}
            tintColor={Brand.colors.primary}
          />
        }
        ListHeaderComponent={
          pinnedChats.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
                PINNED CONVERSATIONS
              </Text>
              {pinnedChats.map((chat) => (
                <ConversationRow
                  key={chat.id}
                  chat={chat}
                  onPress={onOpenChat}
                  onOpenMenu={onOpenMenu}
                />
              ))}
              <Text
                style={[
                  styles.sectionLabel,
                  { color: theme.textSecondary, marginTop: 12 },
                ]}>
                STARRED MESSAGES
              </Text>
            </View>
          ) : (
            <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
              STARRED MESSAGES
            </Text>
          )
        }
        ListEmptyComponent={
          loading ? (
            <View style={styles.centered}>
              <ActivityIndicator color={Brand.colors.primary} />
            </View>
          ) : (
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                No starred messages yet
              </Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Long-press any message in a chat to star it for quick access.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => onOpenChatById(item.conversationId)}
            style={({ pressed }) => [
              styles.msgCard,
              { backgroundColor: theme.card, borderColor: theme.border },
              pressed && { opacity: 0.85 },
            ]}>
            <View style={styles.msgBody}>
              <Text numberOfLines={3} style={[styles.msgText, { color: theme.text }]}>
                {item.content || '[Media message]'}
              </Text>
              <Text style={[styles.msgTime, { color: theme.textSecondary }]}>
                {new Date(item.createdAt).toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                })}
              </Text>
            </View>
            <Pressable onPress={() => void handleUnstar(item.id)} hitSlop={8}>
              <SymbolView
                name={{ ios: 'star.fill', android: 'star', web: 'star' }}
                size={18}
                tintColor={Brand.colors.primary}
              />
            </Pressable>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  title: { fontSize: 20, fontWeight: '700' },
  listContent: { gap: 8, padding: 12 },
  section: { gap: 4, marginBottom: 8 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: 4,
    paddingHorizontal: 4,
  },
  centered: {
    alignItems: 'center',
    gap: 6,
    justifyContent: 'center',
    padding: 28,
  },
  emptyTitle: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 13, textAlign: 'center' },
  msgCard: {
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 10,
    padding: 12,
  },
  msgBody: { flex: 1, gap: 4 },
  msgText: { fontSize: 14, lineHeight: 20 },
  msgTime: { fontSize: 11 },
});
