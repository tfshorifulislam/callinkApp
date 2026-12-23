import { useEffect, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import {
  canUseFullScreenIntent,
  openFullScreenIntentSettings,
} from "@/services/calls/native-call-service";

const IS_ANDROID_14_PLUS =
  Platform.OS === "android" &&
  typeof Platform.Version === "number" &&
  Platform.Version >= 34;

export interface FullScreenCallBannerProps {
  currentUserId: string;
}

/**
 * Prompts Android 14+ users to enable full-screen incoming call permission
 * when disabled, syncing automatically when returning from OS settings.
 */
export function FullScreenCallBanner({
  currentUserId,
}: FullScreenCallBannerProps) {
  const theme = useTheme();
  const [allowed, setAllowed] = useState(true);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!IS_ANDROID_14_PLUS || !currentUserId) return;
    let active = true;
    const syncFsiStatus = () => {
      void canUseFullScreenIntent()
        .then((result) => {
          if (active) setAllowed(result);
        })
        .catch(() => {});
    };
    syncFsiStatus();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") syncFsiStatus();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [currentUserId]);

  if (!IS_ANDROID_14_PLUS || allowed || dismissed) return null;

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: theme.backgroundElement,
          borderColor: theme.border,
        },
      ]}
    >
      <Text style={[styles.bannerText, { color: theme.text }]}>
        Enable full-screen incoming calls so calls appear over your lock screen.
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Enable full-screen incoming calls"
        onPress={() => void openFullScreenIntentSettings()}
        style={[
          styles.enableBtn,
          { backgroundColor: Brand.colors.primary },
        ]}
      >
        <Text style={[styles.enableText, { color: theme.primaryForeground }]}>
          Enable
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss full-screen call prompt"
        onPress={() => setDismissed(true)}
        hitSlop={8}
      >
        <Text style={[styles.dismissText, { color: theme.textSecondary }]}>
          Dismiss
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bannerText: { flex: 1, fontSize: 12, fontWeight: "600" },
  enableBtn: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  enableText: {
    fontSize: 12,
    fontWeight: "700",
  },
  dismissText: {
    fontSize: 12,
    fontWeight: "600",
  },
});
