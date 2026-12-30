import { useLocalSearchParams, useRouter } from "expo-router";
import { ArrowLeft } from "lucide-react-native";
import { useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { MutualsList } from "@/components/mutuals/MutualsList";
import {
  useMutualsData,
  type FollowTabKey,
} from "@/hooks/use-mutuals-data";
import { useTheme } from "@/hooks/use-theme";
import type { PublicUser } from "@/types/chat";

export default function FollowersFollowingScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{
    initialTab?: string;
    userId?: string;
  }>();

  const initialTab: FollowTabKey =
    params.initialTab === "following" ? "following" : "followers";
  const targetUserId =
    typeof params.userId === "string" && params.userId.trim()
      ? params.userId.trim()
      : undefined;

  const {
    tab,
    setTab,
    items,
    loading,
    refreshing,
    loadingMore,
    actingIds,
    handleRefresh,
    handleLoadMore,
    handleToggleFollow,
  } = useMutualsData(initialTab, targetUserId);

  const handleOpenProfile = useCallback(
    (user: PublicUser) => {
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: user.id,
          viewUsername: user.username ?? "",
          viewName: user.name ?? "",
          viewAvatarUrl: user.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [router],
  );

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safe, { backgroundColor: theme.background }]}
    >
      <View
        style={[
          styles.header,
          { borderBottomColor: theme.border },
        ]}
      >
        <Pressable
          accessibilityLabel="Go back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.back()}
          style={styles.backBtn}
        >
          <ArrowLeft size={22} color={theme.text} />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>
          Followers & Following
        </Text>
        <View style={styles.backBtn} />
      </View>

      <View
        style={[
          styles.tabsRow,
          { borderBottomColor: theme.border },
        ]}
      >
        <Pressable
          onPress={() => setTab("followers")}
          style={[
            styles.tabBtn,
            tab === "followers"
              ? { borderBottomColor: theme.primary, borderBottomWidth: 2 }
              : null,
          ]}
        >
          <Text
            style={[
              styles.tabText,
              {
                color: tab === "followers" ? theme.text : theme.textSecondary,
              },
            ]}
          >
            Followers
          </Text>
        </Pressable>

        <Pressable
          onPress={() => setTab("following")}
          style={[
            styles.tabBtn,
            tab === "following"
              ? { borderBottomColor: theme.primary, borderBottomWidth: 2 }
              : null,
          ]}
        >
          <Text
            style={[
              styles.tabText,
              {
                color: tab === "following" ? theme.text : theme.textSecondary,
              },
            ]}
          >
            Following
          </Text>
        </Pressable>
      </View>

      <MutualsList
        tab={tab}
        items={items}
        loading={loading}
        refreshing={refreshing}
        loadingMore={loadingMore}
        actingIds={actingIds}
        onRefresh={handleRefresh}
        onLoadMore={handleLoadMore}
        onOpenProfile={handleOpenProfile}
        onToggleFollow={(item) => void handleToggleFollow(item)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
  },
  tabsRow: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
  },
  tabText: {
    fontSize: 14,
    fontWeight: "600",
  },
});
