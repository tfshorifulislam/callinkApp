import { useEffect, useState } from "react";
import {
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import { SettingsScreenShell } from "@/components/settings/SettingsLayout";
import { Brand } from "@/constants/brand";
import { useMySettings } from "@/hooks/use-my-settings";
import { useTheme } from "@/hooks/use-theme";
import {
  getRingtoneMode,
  setRingtoneMode as persistRingtoneMode,
  type RingtoneMode,
} from "@/services/calls/call-ringtone";
import {
  canDrawOverlays,
  canUseFullScreenIntent,
  openFullScreenIntentSettings,
  openOverlaySettings,
  syncNativeCallRuntimeConfig,
} from "@/services/calls/native-call-service";

const IS_ANDROID_14_PLUS =
  Platform.OS === "android" &&
  typeof Platform.Version === "number" &&
  Platform.Version >= 34;
const IS_ANDROID_OVERLAY_SUPPORTED =
  Platform.OS === "android" &&
  (typeof Platform.Version !== "number" || Platform.Version < 35);

export default function NotificationSettingsScreen() {
  const theme = useTheme();
  const { settings, handleToggleSetting } = useMySettings();

  const [ringtoneMode, setRingtoneModeState] = useState<RingtoneMode>("normal");
  const [fullScreenCallAllowed, setFullScreenCallAllowed] = useState(true);
  const [overlayCallAllowed, setOverlayCallAllowed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getRingtoneMode()
      .then((mode) => {
        if (!cancelled) {
          setRingtoneModeState(mode);
          void syncNativeCallRuntimeConfig({ ringtoneMode: mode });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!IS_ANDROID_14_PLUS && !IS_ANDROID_OVERLAY_SUPPORTED) return;
    let active = true;
    const checkCallPermissions = () => {
      if (IS_ANDROID_14_PLUS) {
        void canUseFullScreenIntent()
          .then((allowed) => {
            if (active) setFullScreenCallAllowed(allowed);
          })
          .catch(() => {});
      }
      if (IS_ANDROID_OVERLAY_SUPPORTED) {
        void canDrawOverlays()
          .then((allowed) => {
            if (active) setOverlayCallAllowed(allowed);
          })
          .catch(() => {});
      }
    };
    checkCallPermissions();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") checkCallPermissions();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return (
    <SettingsScreenShell title="Notifications">
      <View style={styles.list}>
        <View style={[styles.switchRow, { borderColor: theme.border }]}>
          <Text style={[styles.switchLabel, { color: theme.text }]}>
            Notification sounds
          </Text>
          <Switch
            value={settings.soundsEnabled}
            onValueChange={(val) =>
              void handleToggleSetting("soundsEnabled", val)
            }
            trackColor={{ true: Brand.colors.primary, false: theme.border }}
          />
        </View>

        <View
          style={[
            styles.switchRow,
            !IS_ANDROID_14_PLUS &&
              !IS_ANDROID_OVERLAY_SUPPORTED &&
              styles.switchRowLast,
            { borderColor: theme.border },
          ]}
        >
          <Text style={[styles.switchLabel, { color: theme.text }]}>
            Call ringtone
          </Text>
          <View style={styles.pillRow}>
            {(
              [
                ["normal", "Normal"],
                ["loud", "Loud"],
              ] as [RingtoneMode, string][]
            ).map(([mode, label]) => {
              const active = ringtoneMode === mode;
              return (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  accessibilityLabel={`${label} call ringtone`}
                  onPress={() => {
                    setRingtoneModeState(mode);
                    persistRingtoneMode(mode);
                    void syncNativeCallRuntimeConfig({ ringtoneMode: mode });
                  }}
                  style={({ pressed }) => [
                    styles.pill,
                    {
                      backgroundColor: active
                        ? Brand.colors.primary
                        : theme.backgroundElement,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={{
                      color: active
                        ? theme.primaryForeground
                        : theme.text,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {IS_ANDROID_14_PLUS ? (
          <View
            style={[
              styles.switchRow,
              !IS_ANDROID_OVERLAY_SUPPORTED && styles.switchRowLast,
              { borderColor: theme.border },
            ]}
          >
            <View style={styles.rowInfo}>
              <Text style={[styles.switchLabel, { color: theme.text }]}>
                Full-screen incoming calls
              </Text>
              <Text style={[styles.subLabel, { color: theme.textSecondary }]}>
                Allow incoming calls to appear over your lock screen
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Manage full-screen incoming call permission"
              onPress={() => void openFullScreenIntentSettings()}
              style={({ pressed }) => [
                styles.pill,
                {
                  backgroundColor: fullScreenCallAllowed
                    ? theme.backgroundElement
                    : Brand.colors.primary,
                },
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={{
                  color: fullScreenCallAllowed
                    ? theme.text
                    : theme.primaryForeground,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {fullScreenCallAllowed ? "Allowed" : "Enable"}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {IS_ANDROID_OVERLAY_SUPPORTED ? (
          <View
            style={[
              styles.switchRow,
              styles.switchRowLast,
              { borderColor: theme.border },
            ]}
          >
            <View style={styles.rowInfo}>
              <Text style={[styles.switchLabel, { color: theme.text }]}>
                Full-screen over other apps
              </Text>
              <Text style={[styles.subLabel, { color: theme.textSecondary }]}>
                Optional: show full-screen calls while screen is unlocked
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Manage display over other apps permission"
              onPress={() => void openOverlaySettings()}
              style={({ pressed }) => [
                styles.pill,
                {
                  backgroundColor: overlayCallAllowed
                    ? theme.backgroundElement
                    : Brand.colors.primary,
                },
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={{
                  color: overlayCallAllowed
                    ? theme.text
                    : theme.primaryForeground,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                {overlayCallAllowed ? "Allowed" : "Enable"}
              </Text>
            </Pressable>
          </View>
        ) : null}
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
    gap: 12,
    justifyContent: "space-between",
    paddingVertical: 14,
  },
  switchRowLast: {
    borderBottomWidth: 0,
  },
  rowInfo: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  switchLabel: {
    fontSize: 15,
    fontWeight: "500",
    letterSpacing: -0.1,
  },
  subLabel: {
    fontSize: 12,
    lineHeight: 16,
  },
  pillRow: {
    flexDirection: "row",
    gap: 8,
  },
  pill: {
    alignItems: "center",
    borderRadius: 999,
    justifyContent: "center",
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  pressed: {
    opacity: 0.72,
  },
});
