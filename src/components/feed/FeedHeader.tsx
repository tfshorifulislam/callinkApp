import { useRouter } from "expo-router";
import { Bell } from "lucide-react-native";
import { memo } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { withAlpha } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import { useNotifications } from "@/providers/notifications-provider";
import type { FeedTabFilter } from "@/services/api/feed.api";

export const FEED_AVATAR_CONTENT_GAP = 8;

export const FeedHeader = memo(function FeedHeader() {
  const theme = useTheme();
  const router = useRouter();
  const { unreadCount } = useNotifications();

  return (
    <View style={styles.header}>
      <View accessible accessibilityLabel="beeSky" style={styles.wordmarkWrap}>
        <Image
          source={require("@/assets/images/beesky.png")}
          style={styles.logo}
          resizeMode="contain"
        />
      </View>

      <Pressable
        accessibilityLabel={
          unreadCount > 0
            ? `Notifications, ${unreadCount > 99 ? "99+" : unreadCount} unread`
            : "Notifications"
        }
        accessibilityRole="button"
        hitSlop={10}
        onPress={() => router.push("/notifications")}
        style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
      >
        <Bell size={19} color={theme.text} strokeWidth={1.85} />
        {unreadCount > 0 ? (
          <View
            style={[
              styles.badge,
              {
                backgroundColor: theme.primary,
                borderColor: theme.background,
              },
            ]}
          >
            <Text
              style={[styles.badgeText, { color: theme.primaryForeground }]}
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
});

const FEED_TABS: readonly { key: FeedTabFilter; label: string }[] = [
  { key: "discover", label: "Discover" },
  { key: "following", label: "Following" },
];

export const FeedTabBar = memo(function FeedTabBar({
  activeTab,
  onSelectTab,
}: {
  activeTab: FeedTabFilter;
  onSelectTab: (tab: FeedTabFilter) => void;
}) {
  const theme = useTheme();

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.tabBar,
        { borderBottomColor: withAlpha(theme.border, 0.7) },
      ]}
    >
      {FEED_TABS.map((tab) => {
        const selected = activeTab === tab.key;
        return (
          <Pressable
            key={tab.key}
            accessibilityLabel={tab.label}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onSelectTab(tab.key)}
            style={({ pressed }) => [
              styles.tabButton,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.tabLabel,
                {
                  color: selected ? theme.text : theme.textSecondary,
                  fontWeight: selected ? "700" : "600",
                },
              ]}
            >
              {tab.label}
            </Text>
            <View
              style={[
                styles.tabIndicator,
                {
                  backgroundColor: selected ? theme.primary : "transparent",
                },
              ]}
            />
          </Pressable>
        );
      })}
    </View>
  );
});

export const FeedComposer = memo(function FeedComposer({
  onPress,
}: {
  onPress: () => void;
}) {
  const theme = useTheme();
  const { session } = useAuth();
  const userName = session?.user.name ?? "";

  return (
    <Pressable
      accessibilityHint="Opens the post composer"
      accessibilityLabel="Share on beeSky"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.composer,
        { borderBottomColor: withAlpha(theme.border, 0.7) },
        pressed && styles.composerPressed,
      ]}
    >
      <AvatarBadge
        uri={session?.user.avatarUrl ?? null}
        name={userName}
        size={34}
      />
      <View
        style={[
          styles.composerPill,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: withAlpha(theme.border, 0.6),
          },
        ]}
      >
        <Text
          style={[
            styles.composerPlaceholder,
            { color: theme.textSecondary },
          ]}
        >
          Share on beeSky…
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  header: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    minHeight: 50,
    paddingHorizontal: 16,
    paddingBottom: 8,
    paddingTop: 4,
  },
  wordmarkWrap: {
    height: 34,
    justifyContent: "center",
    overflow: "hidden",
    width: 78,
  },
  logo: {
    height: 88,
    marginLeft: -6,
    width: 88,
  },
  iconButton: {
    alignItems: "center",
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  badge: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    height: 16,
    justifyContent: "center",
    minWidth: 16,
    paddingHorizontal: 3.5,
    position: "absolute",
    right: 0,
    top: 0,
  },
  badgeText: {
    fontSize: 9,
    fontWeight: "700",
  },
  tabBar: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    paddingHorizontal: 16,
  },
  tabButton: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 42,
    paddingTop: 4,
  },
  tabLabel: {
    fontSize: 14,
    lineHeight: 19,
    paddingBottom: 9,
  },
  tabIndicator: {
    borderRadius: 999,
    bottom: 0,
    height: 2.5,
    position: "absolute",
    width: 48,
  },
  composer: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  composerPressed: {
    opacity: 0.72,
  },
  composerPill: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: "row",
    minHeight: 38,
    paddingHorizontal: 14,
  },
  composerPlaceholder: {
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.65,
  },
});
