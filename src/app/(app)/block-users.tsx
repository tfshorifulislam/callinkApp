import { useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { EmptyState } from "@/components/shared/EmptyState";
import { ListSkeleton } from "@/components/shared/SkeletonLayouts";
import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { useTheme } from "@/hooks/use-theme";
import {
  fetchBlockedUsersList,
  unblockUserAndRefresh,
} from "@/services/api/blocked-users";
import { getBlockedUsers, unblockUser } from "@/services/api/users.api";
import type { PublicUser } from "@/types/chat";

export default function BlockUsersScreen() {
  const router = useRouter();
  const theme = useTheme();

  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unblockingIds, setUnblockingIds] = useState<Record<string, boolean>>(
    {},
  );
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadBlockedUsers = useCallback(
    async (mode: "initial" | "refresh" = "initial") => {
      if (mode === "refresh") {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const result = await fetchBlockedUsersList({ getBlockedUsers });
      if (!mountedRef.current) return;

      if (result.ok) {
        setUsers(result.users);
        setError(null);
      } else {
        setError(result.error);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [],
  );

  useEffect(() => {
    let active = true;
    void fetchBlockedUsersList({ getBlockedUsers }).then((result) => {
      if (!active || !mountedRef.current) return;
      if (result.ok) {
        setUsers(result.users);
        setError(null);
      } else {
        setError(result.error);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleUnblock = useCallback(
    async (user: PublicUser) => {
      if (unblockingIds[user.id]) return;

      setUnblockingIds((prev) => ({ ...prev, [user.id]: true }));
      const result = await unblockUserAndRefresh(user.id, users, {
        getBlockedUsers,
        unblockUser,
      });

      if (!mountedRef.current) return;

      setUnblockingIds((prev) => {
        const next = { ...prev };
        delete next[user.id];
        return next;
      });

      if (result.ok) {
        setUsers(result.users);
        setError(null);
      } else {
        Alert.alert("Couldn't unblock user", result.error);
      }
    },
    [unblockingIds, users],
  );

  const renderItem = useCallback(
    ({ item }: { item: PublicUser }) => {
      const isUnblocking = Boolean(unblockingIds[item.id]);

      return (
        <View
          style={[
            styles.rowCard,
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.userInfo}>
            <AvatarBadge uri={item.avatarUrl} name={item.name} size={46} />
            <View style={styles.userMeta}>
              <Text
                numberOfLines={1}
                style={[styles.userName, { color: theme.text }]}
              >
                {item.name}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.userUsername, { color: theme.textSecondary }]}
              >
                @{item.username}
              </Text>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Unblock ${item.name}`}
            disabled={isUnblocking}
            onPress={() => void handleUnblock(item)}
            style={({ pressed }) => [
              styles.unblockButton,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
              (pressed || isUnblocking) && styles.pressed,
            ]}
          >
            {isUnblocking ? (
              <ActivityIndicator size="small" color={theme.text} />
            ) : (
              <Text style={[styles.unblockText, { color: theme.text }]}>
                Unblock
              </Text>
            )}
          </Pressable>
        </View>
      );
    },
    [handleUnblock, theme, unblockingIds],
  );

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Go back"
          hitSlop={8}
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <ArrowLeft size={20} color={theme.text} strokeWidth={2} />
        </Pressable>

        <Text style={[styles.title, { color: theme.text }]}>Block Users</Text>
      </View>

      {loading && users.length === 0 ? (
        <ListSkeleton count={6} showAvatar showTrailing />
      ) : error && users.length === 0 ? (
        <EmptyState
          title={error}
          subtitle="Check your connection and try again."
          isError
          retryLabel="Retry"
          onRetry={() => void loadBlockedUsers("initial")}
        />
      ) : (
        <FlatList
          data={users}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={
            users.length === 0 ? styles.emptyContainer : styles.listContent
          }
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadBlockedUsers("refresh")}
              tintColor={theme.primary}
            />
          }
          ListEmptyComponent={
            <EmptyState
              title="No blocked users"
              subtitle="People you block will appear here. You can unblock them anytime."
            />
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: "center",
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  title: {
    fontSize: 20,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  listContent: {
    gap: 10,
    padding: 16,
    paddingBottom: 32,
  },
  emptyContainer: {
    flexGrow: 1,
  },
  rowCard: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  userInfo: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 12,
    minWidth: 0,
  },
  userMeta: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  userName: {
    fontSize: 15,
    fontWeight: "600",
  },
  userUsername: {
    fontSize: 13,
  },
  unblockButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 34,
    minWidth: 84,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  unblockText: {
    fontSize: 13,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.7,
  },
});
