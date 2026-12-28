import { useRouter } from "expo-router";
import { Bell, Search, User } from "lucide-react-native";
import { memo } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { useTheme } from "@/hooks/use-theme";
import { useMutualUnread } from "@/providers/mutual-unread-provider";
import { useNotifications } from "@/providers/notifications-provider";
import type { UserProfile } from "@/types/chat";

/**
 * Top bar for the home Status feed: left-aligned QMeet logo with Mutual
 * and Notifications shortcut badges on the right. Reads unread counts directly
 * so badge updates never re-render the feed list.
 */
export const StatusHeader = memo(function StatusHeader() {
  const theme = useTheme();
  const router = useRouter();
  const { unreadCount: unreadNotificationCount } = useNotifications();
  const { mutualUnreadCount } = useMutualUnread();

  return (
    <View style={styles.feedHeader}>
      <View
        style={styles.feedTitleWrap}
        accessible
        accessibilityLabel="QMeet"
      >
        <Image
          source={require("@/assets/images/header-logo.png")}
          style={styles.headerLogo}
          resizeMode="contain"
        />
        <Text style={styles.headerWordmark}>meet</Text>
      </View>
      <View style={styles.feedHeaderSideRight}>
        <Pressable
          accessibilityLabel="Search"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.push("/status-search" as never)}
          style={({ pressed }) => [
            styles.headerIconButton,
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.notificationBadgeWrap}>
            <Search size={20} color={theme.text} strokeWidth={1.85} />
          </View>
        </Pressable>

        <Pressable
          accessibilityLabel={
            mutualUnreadCount > 0
              ? `Mutual, ${mutualUnreadCount > 99 ? "99+" : mutualUnreadCount} unread requests`
              : "Mutual"
          }
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.push("/mutual")}
          style={({ pressed }) => [
            styles.headerIconButton,
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.notificationBadgeWrap}>
            <User size={20} color={theme.text} strokeWidth={1.85} />
            {mutualUnreadCount > 0 ? (
              <View
                style={[
                  styles.notificationBadge,
                  {
                    backgroundColor: theme.primary,
                    borderColor: theme.background,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.notificationBadgeText,
                    { color: theme.primaryForeground },
                  ]}
                >
                  {mutualUnreadCount > 99 ? "99+" : mutualUnreadCount}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>

        <Pressable
          accessibilityLabel={
            unreadNotificationCount > 0
              ? `Notifications, ${unreadNotificationCount > 99 ? "99+" : unreadNotificationCount} unread`
              : "Notifications"
          }
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.push("/notifications")}
          style={({ pressed }) => [
            styles.headerIconButton,
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.notificationBadgeWrap}>
            <Bell size={20} color={theme.text} strokeWidth={1.85} />
            {unreadNotificationCount > 0 ? (
              <View
                style={[
                  styles.notificationBadge,
                  {
                    backgroundColor: theme.primary,
                    borderColor: theme.background,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.notificationBadgeText,
                    { color: theme.primaryForeground },
                  ]}
                >
                  {unreadNotificationCount > 99
                    ? "99+"
                    : unreadNotificationCount}
                </Text>
              </View>
            ) : null}
          </View>
        </Pressable>
      </View>
    </View>
  );
});

export interface StatusComposerPromptProps {
  profile: UserProfile | null;
  onPress?: () => void;
}

/**
 * Compact "What's happening?" composer entry bar rendered directly below the
 * home Status header.
 */
export const StatusComposerPrompt = memo(function StatusComposerPrompt({
  profile,
  onPress,
}: StatusComposerPromptProps) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityLabel="Create post"
      accessibilityRole="button"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [
        styles.composerContainer,
        {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: theme.border,
        },
        pressed && styles.composerPressed,
      ]}
    >
      <AvatarBadge
        uri={profile?.avatarUrl}
        name={profile?.name ?? ""}
        size={40}
        online
      />
      <View style={styles.composerInfo}>
        <Text style={[styles.composerName, { color: theme.text }]}>
          {profile?.name ?? ""}
        </Text>
        <Text
          style={[styles.composerPlaceholder, { color: theme.textSecondary }]}
        >
          What&apos;s happening?
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  feedHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    minHeight: 44,
    paddingBottom: 8,
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  feedTitleWrap: {
    alignItems: "center",
    flexDirection: "row",
    gap: 2,
    height: 34,
  },
  feedHeaderSideRight: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    justifyContent: "flex-end",
    marginRight: -4,
  },
  headerIconButton: {
    alignItems: "center",
    height: 34,
    justifyContent: "center",
    width: 28,
  },
  headerLogo: {
    borderRadius: 7,
    height: 28,
    width: 28,
  },
  headerWordmark: {
    color: "#1D9BF0",
    fontSize: 21,
    fontWeight: "600",
    includeFontPadding: false,
    letterSpacing: -0.4,
    lineHeight: 26,
  },
  notificationBadgeWrap: {
    position: "relative",
  },
  notificationBadge: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    height: 16,
    justifyContent: "center",
    minWidth: 16,
    paddingHorizontal: 3.5,
    position: "absolute",
    right: -6,
    top: -5,
  },
  notificationBadgeText: {
    fontSize: 9,
    fontWeight: "700",
  },
  composerContainer: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  composerInfo: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  composerName: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
    lineHeight: 20,
  },
  composerPlaceholder: {
    fontSize: 14,
    lineHeight: 19,
    marginTop: 2,
  },
  composerPressed: {
    opacity: 0.72,
  },
  pressed: {
    opacity: 0.6,
  },
});
