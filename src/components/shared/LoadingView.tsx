import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";

export interface LoadingViewProps {
  size?: "small" | "large";
  color?: string;
  message?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Centered spinner used for full-pane or initial list loading states.
 */
export function LoadingView({
  size,
  color = Brand.colors.primary,
  message,
  style,
}: LoadingViewProps) {
  const theme = useTheme();

  return (
    <View style={[styles.centered, style]}>
      <ActivityIndicator size={size} color={color} />
      {message ? (
        <Text style={[styles.message, { color: theme.textSecondary }]}>
          {message}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  centered: {
    alignItems: "center",
    flex: 1,
    gap: 8,
    justifyContent: "center",
    padding: 24,
  },
  message: {
    fontSize: 13,
    textAlign: "center",
  },
});
