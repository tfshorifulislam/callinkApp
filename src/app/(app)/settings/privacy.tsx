import { StyleSheet, Switch, Text, View } from "react-native";

import { SettingsScreenShell } from "@/components/settings/SettingsLayout";
import { Brand } from "@/constants/brand";
import { useMySettings } from "@/hooks/use-my-settings";
import { useTheme } from "@/hooks/use-theme";

const PRIVACY_ITEMS = [
  { key: "showOnlineStatus", label: "Show online status" },
  { key: "showLastSeen", label: "Show last seen" },
  { key: "showReadReceipts", label: "Read receipts" },
] as const;

export default function PrivacySettingsScreen() {
  const theme = useTheme();
  const { settings, handleToggleSetting } = useMySettings();

  return (
    <SettingsScreenShell title="Privacy">
      <View style={styles.list}>
        {PRIVACY_ITEMS.map(({ key, label }, index) => (
          <View
            key={key}
            style={[
              styles.switchRow,
              { borderColor: theme.border },
              index === PRIVACY_ITEMS.length - 1 && styles.switchRowLast,
            ]}
          >
            <Text style={[styles.switchLabel, { color: theme.text }]}>
              {label}
            </Text>
            <Switch
              value={settings[key]}
              onValueChange={(val) => void handleToggleSetting(key, val)}
              trackColor={{ true: Brand.colors.primary, false: theme.border }}
            />
          </View>
        ))}
      </View>
    </SettingsScreenShell>
  );
}

const styles = StyleSheet.create({
  list: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  switchRow: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 14,
  },
  switchRowLast: {
    borderBottomWidth: 0,
  },
  switchLabel: {
    fontSize: 15,
    fontWeight: "500",
    letterSpacing: -0.1,
  },
});
