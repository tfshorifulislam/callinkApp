import { useRouter } from "expo-router";
import { Bell, User } from "lucide-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import { useMutualUnread } from "@/providers/mutual-unread-provider";
import { useNotifications } from "@/providers/notifications-provider";
import type { UserProfile } from "@/types/chat";

/**
 * Top bar for the home Status feed: centered QMeet branding with Mutual and
 * Notifications shortcut badges on the right. Reads unread counts directly so
 * badge updates never re-render the feed list.
 */
export const StatusHeader = memo(function StatusHeader() {
  const theme = useTheme();
  const router = useRouter();
  const { unreadCount: unreadNotificationCount } = useNotifications();
  const { mutualUnreadCount } = useMutualUnread();

  return (
    <View style={styles.feedHeader}>
      <View style={styles.feedHeaderSideLeft} />
      <Text style={styles.feedTitle}>
        <Text style={{ color: Brand.colors.primary }}>Q</Text>
        <Text style={{ color: theme.text }}>Meet</Text>
      </Text>
      <View style={styles.feedHeaderSideRight}>
        <Pressable
          accessibilityLabel={
            mutualUnreadCount > 0
              ? `Mutual, ${mutualUnreadCount > 99 ? "99+" : mutualUnreadCount} unread requests`
              : "Mutual"
          }
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.push("/mutual")}
          style={({ pressed }) => (pressed ? styles.pressed : undefined)}
        >
          <View style={styles.notificationBadgeWrap}>
            <User size={21} color={theme.text} strokeWidth={1.9} />
            {mutualUnreadCount > 0 ? (
              <View
                style={[
                  styles.notificationBadge,
                  {
                    backgroundColor: theme.error,
                    borderColor: theme.background,
                  },
                ]}
              >
                <Text
                  style={[styles.notificationBadgeText, { color: "#FFFFFF" }]}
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
          hitSlop={8}
          onPress={() => router.push("/notifications")}
          style={({ pressed }) => (pressed ? styles.pressed : undefined)}
        >
          <View style={styles.notificationBadgeWrap}>
            <Bell size={21} color={theme.text} strokeWidth={1.9} />
            {unreadNotificationCount > 0 ? (
              <View
                style={[
                  styles.notificationBadge,
                  {
                    backgroundColor: Brand.colors.primary,
                    borderColor: theme.background,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.notificationBadgeText,
                    { color: Brand.colors.primaryForeground },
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
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 8,
  },
  feedHeaderSideLeft: {
    flex: 1,
  },
  feedHeaderSideRight: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 18,
    justifyContent: "flex-end",
  },
  feedTitle: {
    fontSize: 22,
    fontWeight: "800",
    letterSpacing: -0.4,
  },
  notificationBadgeWrap: {
    position: "relative",
  },
  notificationBadge: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    height: 18,
    justifyContent: "center",
    minWidth: 18,
    paddingHorizontal: 4,
    position: "absolute",
    right: -7,
    top: -6,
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
