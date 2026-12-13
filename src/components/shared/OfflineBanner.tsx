import { SymbolView } from "expo-symbols";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

import { useTheme } from "@/hooks/use-theme";

type OfflineBannerProps = {
  /** Connectivity signal; the banner itself debounces brief dropouts. */
  visible: boolean;
  style?: StyleProp<ViewStyle>;
};

const SHOW_DELAY_MS = 1200;

/**
 * Shared offline indicator for Chat and Status. Shows only the single
 * "You're currently offline" message, appears after a short delay so brief
 * connectivity flips don't flash it, and disappears immediately on reconnect.
 */
export function OfflineBanner({ visible, style }: OfflineBannerProps) {
  const theme = useTheme();
  const [show, setShow] = useState(false);
  const [prevVisible, setPrevVisible] = useState(visible);

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (!visible) setShow(false);
  }

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => setShow(true), SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [visible]);

  if (!show) return null;

  return (
    <View
      pointerEvents="none"
      style={[
        styles.banner,
        {
          backgroundColor: theme.backgroundSelected,
          borderColor: theme.border,
        },
        style,
      ]}
    >
      <SymbolView
        name={{
          ios: "wifi.slash",
          android: "cloud_off",
          web: "cloud_off",
        }}
        size={14}
        tintColor={theme.text}
      />
      <Text style={[styles.text, { color: theme.text }]}>
        You&apos;re currently offline
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    alignItems: "center",
    alignSelf: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 6,
    marginVertical: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  text: {
    fontSize: 12,
    fontWeight: "600",
  },
});
