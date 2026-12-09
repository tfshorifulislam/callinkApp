import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

import { AvatarBadge } from "./AvatarBadge";

type BottomProfileBarProps = {
  name: string;
  username?: string;
  avatarUrl?: string | null;
  online: boolean;
  notificationsEnabled: boolean;
  onToggleNotifications: () => void;
  onOpenSettings: () => void;
};

export function BottomProfileBar({
  name,
  username,
  avatarUrl,
  online,
  onOpenSettings,
  notificationsEnabled,
  onToggleNotifications,
}: BottomProfileBarProps) {
  const theme = useTheme();

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.card,
          borderTopColor: theme.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open profile"
        onPress={onOpenSettings}
        style={({ pressed }) => [styles.profile, pressed && styles.pressed]}
      >
        <AvatarBadge uri={avatarUrl} name={name} size={42} online={online} />

        <View style={styles.identity}>
          <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
            {name}
          </Text>

          <View style={styles.statusRow}>
            <Text
              numberOfLines={1}
              style={[styles.username, { color: theme.textSecondary }]}
            >
              {username ? `@${username}` : online ? "Online" : "Offline"}
            </Text>
          </View>
        </View>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          notificationsEnabled ? "Mute notifications" : "Enable notifications"
        }
        onPress={onToggleNotifications}
        style={({ pressed }) => [
          styles.notificationButton,
          {
            backgroundColor: notificationsEnabled
              ? theme.backgroundElement
              : theme.border,
            borderColor: theme.border,
          },
          pressed && styles.pressed,
        ]}
      >
        <SymbolView
          name={{
            ios: notificationsEnabled ? "bell.fill" : "bell.slash.fill",
            android: notificationsEnabled
              ? "notifications"
              : "notifications_off",
            web: notificationsEnabled ? "notifications" : "notifications_off",
          }}
          size={19}
          tintColor={notificationsEnabled ? theme.text : theme.textSecondary}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  profile: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 11,
    minWidth: 0,
  },
  identity: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  name: {
    fontSize: 14,
    fontWeight: "700",
    letterSpacing: 0.1,
  },
  statusRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  statusDot: {
    borderRadius: 4,
    height: 7,
    width: 7,
  },
  username: {
    fontSize: 11,
    fontWeight: "500",
  },
  notificationButton: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  pressed: {
    opacity: 0.6,
  },
});
