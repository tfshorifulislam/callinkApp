import { useRouter } from "expo-router";
import {
  Bell,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Palette,
  User,
} from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import {
  SettingsMenuRow,
  SettingsScreenShell,
} from "@/components/settings/SettingsLayout";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";

const ICON_SIZE = 19;
const ICON_STROKE = 1.85;

export default function SettingsMenuScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { signOut } = useAuth();

  return (
    <SettingsScreenShell title="Edit Profile & Settings">
      <View style={styles.sectionBlock}>
        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
          Edit Profile
        </Text>
        <SettingsMenuRow
          icon={
            <User
              size={ICON_SIZE}
              color={theme.text}
              strokeWidth={ICON_STROKE}
            />
          }
          title="Profile Name"
          description="Change your name, username, bio, and profile photo"
          onPress={() => router.push("/settings/profile" as never)}
          showDivider={false}
        />
      </View>

      <View style={[styles.groupDivider, { backgroundColor: theme.border }]} />

      <View style={styles.sectionBlock}>
        <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
          Settings
        </Text>
        <SettingsMenuRow
          icon={
            <Palette
              size={ICON_SIZE}
              color={theme.text}
              strokeWidth={ICON_STROKE}
            />
          }
          title="Appearance"
          description="System, light, or dark theme"
          onPress={() => router.push("/settings/appearance" as never)}
        />
        <SettingsMenuRow
          icon={
            <Lock
              size={ICON_SIZE}
              color={theme.text}
              strokeWidth={ICON_STROKE}
            />
          }
          title="Privacy"
          description="Online status, last seen, and read receipts"
          onPress={() => router.push("/settings/privacy" as never)}
        />
        <SettingsMenuRow
          icon={
            <Bell
              size={ICON_SIZE}
              color={theme.text}
              strokeWidth={ICON_STROKE}
            />
          }
          title="Notifications"
          description="Notification sounds, call ringtone, and call alerts"
          onPress={() => router.push("/settings/notifications" as never)}
        />
        <SettingsMenuRow
          icon={
            <KeyRound
              size={ICON_SIZE}
              color={theme.text}
              strokeWidth={ICON_STROKE}
            />
          }
          title="Encryption & Linked Devices"
          description="Manage linked devices and verify safety numbers"
          onPress={() => router.push("/settings/encryption" as never)}
        />
        <SettingsMenuRow
          icon={
            <HardDrive
              size={ICON_SIZE}
              color={theme.text}
              strokeWidth={ICON_STROKE}
            />
          }
          title="Storage & Cache"
          description="View offline cache usage and clear cached data"
          onPress={() => router.push("/settings/storage" as never)}
          showDivider={false}
        />
      </View>

      <View style={[styles.groupDivider, { backgroundColor: theme.border }]} />

      <View style={styles.signOutSection}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Sign out"
          onPress={() => {
            router.back();
            void signOut();
          }}
          style={({ pressed }) => [
            styles.signOutBtn,
            { backgroundColor: theme.error },
            pressed && styles.signOutPressed,
          ]}
        >
          <LogOut size={18} color={theme.onMedia} strokeWidth={1.9} />
          <Text style={[styles.signOutText, { color: theme.onMedia }]}>
            Sign out
          </Text>
        </Pressable>
      </View>
    </SettingsScreenShell>
  );
}

const styles = StyleSheet.create({
  sectionBlock: {
    paddingTop: 14,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.4,
    paddingBottom: 4,
    paddingHorizontal: 16,
    textTransform: "uppercase",
  },
  groupDivider: {
    height: StyleSheet.hairlineWidth,
    marginTop: 6,
    opacity: 0.6,
  },
  signOutSection: {
    paddingHorizontal: 16,
    paddingTop: 18,
  },
  signOutBtn: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    paddingVertical: 13,
    width: "100%",
  },
  signOutPressed: {
    opacity: 0.85,
  },
  signOutText: {
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
});
