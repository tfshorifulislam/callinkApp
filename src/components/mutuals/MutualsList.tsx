import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { MutualsItem } from "@/components/mutuals/MutualsItem";
import type { FollowTabKey } from "@/hooks/use-mutuals-data";
import { useTheme } from "@/hooks/use-theme";
import type { FollowUserItem } from "@/services/api/follows.api";
import type { PublicUser } from "@/types/chat";

export interface MutualsListProps {
  tab: FollowTabKey;
  items: FollowUserItem[];
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  actingIds: Set<string>;
  onRefresh: () => void;
  onLoadMore: () => void;
  onOpenProfile: (user: PublicUser) => void;
  onToggleFollow: (item: FollowUserItem) => void;
}

export function MutualsList({
  tab,
  items,
  loading,
  refreshing,
  loadingMore,
  actingIds,
  onRefresh,
  onLoadMore,
  onOpenProfile,
  onToggleFollow,
}: MutualsListProps) {
  const theme = useTheme();

  if (loading && items.length === 0) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => (
        <MutualsItem
          item={item}
          acting={actingIds.has(item.user.id)}
          onOpenProfile={onOpenProfile}
          onToggleFollow={onToggleFollow}
        />
      )}
      onEndReached={onLoadMore}
      onEndReachedThreshold={0.4}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={theme.primary}
        />
      }
      ListFooterComponent={
        loadingMore ? (
          <View style={styles.footerLoader}>
            <ActivityIndicator size="small" color={theme.primary} />
          </View>
        ) : undefined
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {tab === "followers" ? "No followers yet" : "Not following anyone yet"}
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            {tab === "followers"
              ? "When someone follows this account, they will appear here."
              : "Accounts followed will appear here."}
          </Text>
        </View>
      }
      contentContainerStyle={items.length === 0 ? styles.emptyContainer : undefined}
    />
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  footerLoader: {
    paddingVertical: 16,
    alignItems: "center",
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: "center",
  },
  empty: {
    alignItems: "center",
    paddingHorizontal: 32,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "600",
    textAlign: "center",
  },
  emptySub: {
    fontSize: 14,
    textAlign: "center",
  },
});
