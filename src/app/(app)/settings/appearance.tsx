import { Check } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { SettingsScreenShell } from "@/components/settings/SettingsLayout";
import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import { useThemePreference } from "@/providers/theme-preference-provider";

const THEME_OPTIONS = [
  { key: "system", label: "System", subtitle: "Match device appearance" },
  { key: "light", label: "Light", subtitle: "Always use light theme" },
  { key: "dark", label: "Dark", subtitle: "Always use dark theme" },
] as const;

export default function AppearanceSettingsScreen() {
  const theme = useTheme();
  const themePref = useThemePreference();

  return (
    <SettingsScreenShell title="Appearance">
      <View style={styles.list}>
        {THEME_OPTIONS.map((option, index) => {
          const active = themePref?.preference === option.key;
          const isLast = index === THEME_OPTIONS.length - 1;
          return (
            <Pressable
              key={option.key}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              onPress={() => themePref?.setPreference(option.key)}
              style={({ pressed }) => [
                styles.row,
                pressed && { backgroundColor: theme.backgroundElement },
              ]}
            >
              <View style={styles.rowInner}>
                <View style={styles.textCol}>
                  <Text style={[styles.label, { color: theme.text }]}>
                    {option.label}
                  </Text>
                  <Text
                    style={[styles.subtitle, { color: theme.textSecondary }]}
                  >
                    {option.subtitle}
                  </Text>
                </View>

                <View
                  style={[
                    styles.checkCircle,
                    active
                      ? {
                          backgroundColor: Brand.colors.primary,
                          borderColor: Brand.colors.primary,
                        }
                      : { borderColor: theme.border },
                  ]}
                >
                  {active ? (
                    <Check
                      size={14}
                      color={theme.primaryForeground}
                      strokeWidth={2.5}
                    />
                  ) : null}
                </View>
              </View>

              {!isLast ? (
                <View
                  style={[styles.divider, { backgroundColor: theme.border }]}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </SettingsScreenShell>
  );
}

const styles = StyleSheet.create({
  list: {
    paddingTop: 8,
  },
  row: {
    width: "100%",
  },
  rowInner: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 15,
  },
  textCol: {
    flex: 1,
    gap: 2,
    paddingRight: 16,
  },
  label: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 13,
  },
  checkCircle: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    height: 24,
    justifyContent: "center",
    width: 24,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    opacity: 0.6,
  },
});
