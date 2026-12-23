import { memo, useCallback, useMemo } from "react";
import {
  ActivityIndicator,
  FlatList,
  Platform,
  RefreshControl,
  StyleSheet,
  View,
} from "react-native";

import {
  MutualAllRow,
  MutualIncomingRow,
  MutualOutgoingRow,
  mutualRowStyles,
} from "@/components/mutuals/MutualsItem";
import { EmptyState } from "@/components/shared/EmptyState";
import { useNavBarScrollHandler } from "@/components/shared/navigation/NavBarVisibility";
import { Brand } from "@/constants/brand";
import type { MutualListState, MutualTabKey } from "@/hooks/use-mutuals-data";
import { useTheme } from "@/hooks/use-theme";
import type {
  MutualFriend,
  MutualRequest,
  MutualUser,
} from "@/store/api/baseApi";

const mutualKeyExtractor = (item: MutualRequest | MutualFriend) =>
  "requestId" in item ? item.requestId : item.user.id;

export interface MutualsListProps {
  activeTab: MutualTabKey;
  activeState: MutualListState<MutualRequest> | MutualListState<MutualFriend>;
  actingIds: ReadonlySet<string>;
  onRefresh: () => void;
  onLoadMore: () => void;
  onOpenProfile: (user: MutualUser) => void;
  onMarkViewed: (item: MutualRequest) => void;
  onAccept: (item: MutualRequest) => void;
  onReject: (item: MutualRequest) => void;
  onCancel: (item: MutualRequest) => void;
  onUnmutual: (item: MutualFriend) => void;
}

/**
 * Tabbed list for incoming requests, mutual friends, and outgoing requests,
 * including loading skeleton, empty/error states, and paginated scrolling.
 */
export const MutualsList = memo(function MutualsList({
  activeTab,
  activeState,
  actingIds,
  onRefresh,
  onLoadMore,
  onOpenProfile,
  onMarkViewed,
  onAccept,
  onReject,
  onCancel,
  onUnmutual,
}: MutualsListProps) {
  const theme = useTheme();
  const mutualScrollHandler = useNavBarScrollHandler("mutual");

  const emptyText =
    activeTab === "incoming"
      ? "No mutual requests yet"
      : activeTab === "all"
        ? "You don't have any mutual friends yet"
        : "No pending requests";

  const renderMutualItem = useCallback(
    ({ item }: { item: MutualRequest | MutualFriend }) => {
      if (activeTab === "incoming") {
        const req = item as MutualRequest;
        return (
          <MutualIncomingRow
            item={req}
            theme={theme}
            acting={actingIds.has(req.requestId)}
            onOpenProfile={onOpenProfile}
            onMarkViewed={onMarkViewed}
            onAccept={onAccept}
            onReject={onReject}
          />
        );
      }
      if (activeTab === "all") {
        const friend = item as MutualFriend;
        return (
          <MutualAllRow
            item={friend}
            theme={theme}
            acting={actingIds.has(friend.user.id)}
            onOpenProfile={onOpenProfile}
            onUnmutual={onUnmutual}
          />
        );
      }
      const req = item as MutualRequest;
      return (
        <MutualOutgoingRow
          item={req}
          theme={theme}
          acting={actingIds.has(req.requestId)}
          onOpenProfile={onOpenProfile}
          onCancel={onCancel}
        />
      );
    },
    [
      activeTab,
      theme,
      actingIds,
      onOpenProfile,
      onMarkViewed,
      onAccept,
      onReject,
      onCancel,
      onUnmutual,
    ],
  );

  const mutualRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={activeState.refreshing}
        onRefresh={onRefresh}
        tintColor={Brand.colors.primary}
      />
    ),
    [activeState.refreshing, onRefresh],
  );

  const mutualListEmpty = useMemo(
    () => <EmptyState title={emptyText} titleStyle={styles.emptyTitle} />,
    [emptyText],
  );

  const mutualListFooter = useMemo(
    () =>
      activeState.loadingMore ? (
        <View style={styles.footerLoading}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : undefined,
    [activeState.loadingMore],
  );

  if (activeState.loading && activeState.items.length === 0) {
    return (
      <View style={styles.skeletonList}>
        {Array.from({ length: 6 }).map((_, index) => (
          <View
            key={index}
            style={[
              mutualRowStyles.rowCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <View
              style={[
                styles.skeletonAvatar,
                { backgroundColor: theme.backgroundElement },
              ]}
            />
            <View style={styles.skeletonMeta}>
              <View
                style={[
                  styles.skeletonBar,
                  { backgroundColor: theme.backgroundElement, width: "55%" },
                ]}
              />
              <View
                style={[
                  styles.skeletonBar,
                  { backgroundColor: theme.backgroundElement, width: "35%" },
                ]}
              />
            </View>
          </View>
        ))}
      </View>
    );
  }

  if (activeState.error && activeState.items.length === 0) {
    return (
      <EmptyState
        title="Couldn't load mutuals"
        retryLabel="Retry"
        retryVariant="primary"
        onRetry={onRefresh}
        titleStyle={styles.emptyTitle}
      />
    );
  }

  return (
    <FlatList<MutualRequest | MutualFriend>
      data={activeState.items}
      keyExtractor={mutualKeyExtractor}
      renderItem={renderMutualItem}
      initialNumToRender={8}
      windowSize={7}
      maxToRenderPerBatch={6}
      removeClippedSubviews={Platform.OS === "android"}
      contentContainerStyle={
        activeState.items.length === 0
          ? styles.listContentEmpty
          : styles.listContent
      }
      refreshControl={mutualRefreshControl}
      onScroll={mutualScrollHandler}
      scrollEventThrottle={16}
      onEndReached={onLoadMore}
      onEndReachedThreshold={0.4}
      ListEmptyComponent={mutualListEmpty}
      ListFooterComponent={mutualListFooter}
    />
  );
});

const styles = StyleSheet.create({
  listContent: {
    gap: 12,
    padding: 16,
  },
  listContentEmpty: {
    flexGrow: 1,
    padding: 16,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  footerLoading: {
    alignItems: "center",
    paddingVertical: 16,
  },
  skeletonList: {
    gap: 12,
    padding: 16,
  },
  skeletonAvatar: {
    borderRadius: 999,
    height: 48,
    width: 48,
  },
  skeletonMeta: {
    flex: 1,
    gap: 10,
  },
  skeletonBar: {
    borderRadius: 6,
    height: 12,
  },
});
