import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import { useNotifications } from "@/providers/notifications-provider";

export interface ProfileHeaderProps {
  username: string;
  onSearchPress: () => void;
}

/**
 * Fixed top header bar for Profile: user search trigger left, centered
 * `@username`, and Notifications bell with unread badge right.
 */
export const ProfileHeader = memo(function ProfileHeader({
  username,
  onSearchPress,
}: ProfileHeaderProps) {
  const theme = useTheme();
  const router = useRouter();
  const { unreadCount: unreadNotificationCount } = useNotifications();

  return (
    <View style={[styles.header, { borderBottomColor: theme.border }]}>
      <View style={styles.headerSide}>
        <Pressable
          accessibilityLabel="Search users"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onSearchPress}
        >
          <SymbolView
            name={{
              ios: "magnifyingglass",
              android: "search",
              web: "search",
            }}
            size={22}
            tintColor={theme.text}
          />
        </Pressable>
      </View>

      <Text
        numberOfLines={1}
        style={[styles.headerUsername, { color: theme.text }]}
      >
        {username ? `@${username.replace(/^@/, "")}` : "Profile"}
      </Text>

      <View style={styles.headerSideRight}>
        <Pressable
          accessibilityLabel={
            unreadNotificationCount > 0
              ? `Notifications, ${unreadNotificationCount > 99 ? "99+" : unreadNotificationCount} unread`
              : "Notifications"
          }
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.push("/notifications")}
        >
          <View style={styles.notificationBadgeWrap}>
            <SymbolView
              name={{
                ios: "bell.fill",
                android: "notifications",
                web: "notifications",
              }}
              size={22}
              tintColor={theme.text}
            />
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

const styles = StyleSheet.create({
  header: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "center",
    paddingBottom: 10,
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  headerSide: {
    alignItems: "flex-start",
    flex: 1,
    justifyContent: "center",
  },
  headerSideRight: {
    alignItems: "flex-end",
    flex: 1,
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
  headerUsername: {
    fontSize: 17,
    fontWeight: "700",
    textAlign: "center",
  },
});
