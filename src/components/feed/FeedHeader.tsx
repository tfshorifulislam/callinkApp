import { useRouter } from "expo-router";
import { Bell, Feather } from "lucide-react-native";
import { memo } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { withAlpha } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";
import { useNotifications } from "@/providers/notifications-provider";
import type { UserProfile } from "@/types/chat";

export const FEED_AVATAR_CONTENT_GAP = 8;

export const FeedHeader = memo(function FeedHeader() {
  const theme = useTheme();
  const router = useRouter();
  const { unreadCount } = useNotifications();

  return (
    <View style={styles.header}>
      <View
        accessible
        accessibilityLabel="QMeet"
        style={styles.wordmarkWrap}
      >
        <Image
          source={require("@/assets/images/header-logo.png")}
          style={styles.logo}
          resizeMode="contain"
        />
        <Text style={[styles.wordmark, { color: theme.primary }]}>meet</Text>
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
        style={({ pressed }) => [
          styles.iconButton,
          pressed && styles.pressed,
        ]}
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
            <Text style={[styles.badgeText, { color: theme.primaryForeground }]}>
              {unreadCount > 99 ? "99+" : unreadCount}
            </Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
});

export const FeedComposerPrompt = memo(function FeedComposerPrompt({
  profile,
  onPress,
}: {
  profile: UserProfile | null;
  onPress?: () => void;
}) {
  const theme = useTheme();

  return (
    <View
      style={[
        styles.composerWrap,
        { borderBottomColor: withAlpha(theme.border, 0.7) },
      ]}
    >
      <AvatarBadge
        uri={profile?.avatarUrl}
        name={profile?.name ?? ""}
        size={36}
        online
      />
      <Pressable
        accessibilityLabel="Create post"
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          styles.composerButton,
          { backgroundColor: theme.backgroundElement },
          pressed && styles.pressed,
        ]}
      >
        <Text
          numberOfLines={1}
          style={[styles.composerPlaceholder, { color: theme.textSecondary }]}
        >
          Start a thread...
        </Text>
        <Feather size={16} color={theme.primary} strokeWidth={2} />
      </Pressable>
    </View>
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
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    height: 34,
  },
  logo: {
    borderRadius: 7,
    height: 28,
    width: 28,
  },
  wordmark: {
    fontSize: 22,
    fontWeight: "700",
    includeFontPadding: false,
    letterSpacing: -0.5,
    lineHeight: 27,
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
  composerWrap: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: FEED_AVATAR_CONTENT_GAP,
    paddingHorizontal: 16,
    paddingBottom: 12,
    paddingTop: 4,
  },
  composerButton: {
    alignItems: "center",
    borderRadius: 999,
    flex: 1,
    flexDirection: "row",
    height: 38,
    justifyContent: "space-between",
    paddingHorizontal: 14,
  },
  composerPlaceholder: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.65,
  },
});
