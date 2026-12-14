import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useNavBarScrollHandler } from '@/components/shared/navigation/NavBarVisibility';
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

type ThemeColors = ReturnType<typeof useTheme>;

const starredKeyExtractor = (item: Message) => item.id;

const StarredMessageRow = memo(function StarredMessageRow({
  item,
  theme,
  onOpenChatById,
  onUnstar,
}: {
  item: Message;
  theme: ThemeColors;
  onOpenChatById: (conversationId: string) => void;
  onUnstar: (messageId: string) => void;
}) {
  return (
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
      <Pressable onPress={() => onUnstar(item.id)} hitSlop={8}>
        <SymbolView
          name={{ ios: 'star.fill', android: 'star', web: 'star' }}
          size={18}
          tintColor={Brand.colors.primary}
        />
      </Pressable>
    </Pressable>
  );
});

export function FavoritesPanel({
  pinnedChats,
  onOpenChat,
  onOpenChatById,
  onOpenMenu,
  hideHeader = false,
}: FavoritesPanelProps) {
  const theme = useTheme();
  const favoritesScrollHandler = useNavBarScrollHandler('chat');
  const [starred, setStarred] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadStarred = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const items = await getStarredMessages();
      setStarred(items);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getStarredMessages()
      .then((items) => {
        if (active) {
          setStarred(items);
          setLoadError(false);
        }
      })
      .catch(() => {
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleUnstar = useCallback(
    async (messageId: string) => {
      setStarred((prev) => prev.filter((m) => m.id !== messageId));
      try {
        await unstarMessage(messageId);
      } catch {
        void loadStarred(true);
      }
    },
    [loadStarred]
  );

  const renderStarredItem = useCallback(
    ({ item }: { item: Message }) => (
      <StarredMessageRow
        item={item}
        theme={theme}
        onOpenChatById={onOpenChatById}
        onUnstar={handleUnstar}
      />
    ),
    [theme, onOpenChatById, handleUnstar]
  );

  const refreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={() => void loadStarred(true)}
        tintColor={Brand.colors.primary}
      />
    ),
    [refreshing, loadStarred]
  );

  const listHeader = useMemo(
    () =>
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
            style={[styles.sectionLabel, { color: theme.textSecondary, marginTop: 12 }]}>
            STARRED MESSAGES
          </Text>
        </View>
      ) : (
        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
          STARRED MESSAGES
        </Text>
      ),
    [pinnedChats, onOpenChat, onOpenMenu, theme]
  );

  const listEmpty = useMemo(
    () =>
      loading ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : loadError ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            Couldn’t load starred messages
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            Check your connection and try again.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading starred messages"
            onPress={() => void loadStarred(true)}
            style={[styles.retryBtn, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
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
      ),
    [loading, loadError, loadStarred, theme]
  );

  return (
    <View style={styles.container}>
      {!hideHeader ? (
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>Favorites</Text>
        </View>
      ) : null}

      <FlatList
        data={starred}
        keyExtractor={starredKeyExtractor}
        contentContainerStyle={styles.listContent}
        initialNumToRender={8}
        windowSize={7}
        maxToRenderPerBatch={6}
        removeClippedSubviews={Platform.OS === 'android'}
        onScroll={favoritesScrollHandler}
        scrollEventThrottle={16}
        refreshControl={refreshControl}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        renderItem={renderStarredItem}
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
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: '600' },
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
