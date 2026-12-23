import { BadgeCheck } from "lucide-react-native";
import { memo } from "react";
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/hooks/use-theme";

type VerifiedSealProps = {
  size?: number;
  style?: StyleProp<ViewStyle>;
};

export const VerifiedSeal = memo(function VerifiedSeal({
  size = 16,
  style,
}: VerifiedSealProps) {
  const theme = useTheme();
  return (
    <View style={[styles.wrap, style]}>
      <BadgeCheck
        accessibilityLabel="Verified profile"
        size={size}
        color={theme.primary}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: {
    alignItems: "center",
    alignSelf: "center",
    flexShrink: 0,
    justifyContent: "center",
    ...(Platform.OS === "android" ? { marginTop: 1 } : null),
  },
});