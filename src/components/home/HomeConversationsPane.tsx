import { SymbolView } from "expo-symbols";
import { memo, useCallback, useMemo, useState } from "react";
import {
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { ConversationRow } from "@/components/home/ConversationRow";
import { FavoritesPanel } from "@/components/home/FavoritesPanel";
import { EmptyState } from "@/components/shared/EmptyState";
import { LoadingView } from "@/components/shared/LoadingView";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import { useNavBarScrollHandler } from "@/components/shared/navigation/NavBarVisibility";
import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import type { Chat } from "@/types/chat";

type DmFilter = "all" | "unread" | "groups" | "favorites";

const chatListKeyExtractor = (item: Chat) => item.id;

export interface HomeConversationsPaneProps {
  activeChats: Chat[];
  pinnedChats: Chat[];
  loadingChats: boolean;
  refreshingChats: boolean;
  chatsError: string | null;
  isOffline: boolean;
  unreadTotal: number;
  onRefresh: () => void;
  onRetryLoad: () => void;
  onOpenContacts: () => void;
  onNewChat: () => void;
  onNewGroup: () => void;
  onConversationPress: (chat: Chat) => void;
  onOpenChatById: (conversationId: string) => void;
  onConversationMenu: (chat: Chat) => void;
}

/**
 * Messages tab pane: conversation search, All/Unread/Groups/Favorites filters,
 * Favorites panel, and virtualized conversation list.
 */
export const HomeConversationsPane = memo(function HomeConversationsPane({
  activeChats,
  pinnedChats,
  loadingChats,
  refreshingChats,
  chatsError,
  isOffline,
  unreadTotal,
  onRefresh,
  onRetryLoad,
  onOpenContacts,
  onNewChat,
  onNewGroup,
  onConversationPress,
  onOpenChatById,
  onConversationMenu,
}: HomeConversationsPaneProps) {
  const theme = useTheme();
  const chatScrollHandler = useNavBarScrollHandler("chat");
  const [dmFilter, setDmFilter] = useState<DmFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeChats.filter((c) => {
      if (dmFilter === "unread" && c.unreadCount <= 0) return false;
      if (dmFilter === "groups" && c.type !== "group") return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        (c.lastMessage || "").toLowerCase().includes(q)
      );
    });
  }, [activeChats, dmFilter, searchQuery]);

  const renderChatItem = useCallback(
    ({ item }: { item: Chat }) => (
      <ConversationRow
        chat={item}
        onPress={onConversationPress}
        onOpenMenu={onConversationMenu}
      />
    ),
    [onConversationPress, onConversationMenu],
  );

  const chatRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshingChats}
        onRefresh={onRefresh}
        tintColor={Brand.colors.primary}
      />
    ),
    [refreshingChats, onRefresh],
  );

  const emptyTitle = searchQuery.trim()
    ? "No matching conversations"
    : dmFilter === "unread"
      ? "All caught up!"
      : dmFilter === "groups"
        ? "No groups yet"
        : "No conversations yet";

  const chatListEmpty = useMemo(
    () => (
      <EmptyState
        title={emptyTitle}
        subtitle="Tap the compose icon to start messaging on QMeet."
        titleStyle={styles.emptyTitle}
      />
    ),
    [emptyTitle],
  );

  return (
    <View style={styles.container}>
      <View style={[styles.convHeader, { borderBottomColor: theme.border }]}>
        <View style={styles.convHeaderTop}>
          <Text style={[styles.convTitle, { color: theme.text }]}>Message</Text>
          <View style={styles.convHeaderActions}>
            <Pressable
              accessibilityLabel="Contacts"
              accessibilityRole="button"
              hitSlop={4}
              onPress={onOpenContacts}
              style={({ pressed }) => [
                styles.headerIconBtn,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}
            >
              <SymbolView
                name={{
                  ios: "person.2.fill",
                  android: "people",
                  web: "people",
                }}
                size={17}
                tintColor={theme.text}
              />
            </Pressable>
            <Pressable
              accessibilityLabel="New conversation"
              onPress={dmFilter === "groups" ? onNewGroup : onNewChat}
              style={({ pressed }) => [
                styles.headerPlusBtn,
                { backgroundColor: Brand.colors.primary },
                pressed && { opacity: 0.85 },
              ]}
            >
              <SymbolView
                name={{
                  ios: "square.and.pencil",
                  android: "edit",
                  web: "edit",
                }}
                size={16}
                tintColor={Brand.colors.primaryForeground}
              />
            </Pressable>
          </View>
        </View>

        {dmFilter !== "favorites" ? (
          <View
            style={[
              styles.searchBox,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <SymbolView
              name={{
                ios: "magnifyingglass",
                android: "search",
                web: "search",
              }}
              size={16}
              tintColor={theme.textSecondary}
            />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search conversations..."
              placeholderTextColor={theme.textSecondary}
              style={[styles.searchInput, { color: theme.text }]}
            />
            {searchQuery ? (
              <Pressable onPress={() => setSearchQuery("")} hitSlop={8}>
                <SymbolView
                  name={{
                    ios: "xmark.circle.fill",
                    android: "close",
                    web: "close",
                  }}
                  size={16}
                  tintColor={theme.textSecondary}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
            {dmFilter === "favorites"
              ? "FAVORITES"
              : dmFilter === "groups"
                ? "GROUP CHANNELS"
                : "DIRECT MESSAGES"}
          </Text>
        </View>

        <OfflineBanner visible={isOffline} />

        <View style={styles.filterRow}>
          {(
            [
              { id: "all", label: "All" },
              {
                id: "unread",
                label: unreadTotal > 0 ? `Unread (${unreadTotal})` : "Unread",
              },
              { id: "groups", label: "Groups" },
              { id: "favorites", label: "Favorites" },
            ] as const
          ).map((f) => {
            const active = dmFilter === f.id;
            return (
              <Pressable
                key={f.id}
                onPress={() => setDmFilter(f.id)}
                style={[
                  styles.filterPill,
                  {
                    backgroundColor: active
                      ? Brand.colors.primary
                      : theme.backgroundElement,
                    borderColor: active
                      ? Brand.colors.primaryRing
                      : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.filterText,
                    {
                      color: active
                        ? Brand.colors.primaryForeground
                        : theme.textSecondary,
                    },
                  ]}
                >
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {dmFilter === "favorites" ? (
        <FavoritesPanel
          hideHeader
          pinnedChats={pinnedChats}
          onOpenChat={onConversationPress}
          onOpenChatById={onOpenChatById}
          onOpenMenu={onConversationMenu}
        />
      ) : loadingChats && activeChats.length === 0 ? (
        <LoadingView />
      ) : chatsError && activeChats.length === 0 ? (
        <EmptyState
          title={chatsError}
          isError
          onRetry={onRetryLoad}
          titleStyle={styles.errorText}
        />
      ) : (
        <FlatList
          data={filteredChats}
          keyExtractor={chatListKeyExtractor}
          contentContainerStyle={styles.listContent}
          initialNumToRender={10}
          windowSize={7}
          maxToRenderPerBatch={6}
          removeClippedSubviews={Platform.OS === "android"}
          onScroll={chatScrollHandler}
          scrollEventThrottle={16}
          refreshControl={chatRefreshControl}
          ListEmptyComponent={chatListEmpty}
          renderItem={renderChatItem}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { flex: 1 },
  convHeader: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
    paddingBottom: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  convHeaderTop: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  convTitle: { fontSize: 20, fontWeight: "700", letterSpacing: -0.3 },
  convHeaderActions: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  headerIconBtn: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  headerPlusBtn: {
    alignItems: "center",
    borderRadius: 12,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  searchBox: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  sectionHeader: { paddingTop: 2 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  filterPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  filterText: { fontSize: 12, fontWeight: "700" },
  listContent: { gap: 4, padding: 10 },
  emptyTitle: { fontSize: 16 },
  errorText: { fontSize: 13, fontWeight: "400" },
});
