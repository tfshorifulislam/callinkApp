import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";

export interface EmptyStateProps {
  title: string;
  subtitle?: string;
  isError?: boolean;
  retryLabel?: string;
  retryVariant?: "outline" | "primary";
  onRetry?: () => void;
  style?: StyleProp<ViewStyle>;
  titleStyle?: StyleProp<TextStyle>;
  subtitleStyle?: StyleProp<TextStyle>;
}

/**
 * Centered empty or error state with optional action button, keeping spacing
 * and QMeet typography consistent across lists and panes.
 */
export function EmptyState({
  title,
  subtitle,
  isError = false,
  retryLabel = "Retry",
  retryVariant = "outline",
  onRetry,
  style,
  titleStyle,
  subtitleStyle,
}: EmptyStateProps) {
  const theme = useTheme();
  const isPrimary = retryVariant === "primary";

  return (
    <View style={[styles.centered, style]}>
      <Text
        style={[
          styles.title,
          { color: isError ? theme.error : theme.text },
          titleStyle,
        ]}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          style={[
            styles.subtitle,
            { color: theme.textSecondary },
            subtitleStyle,
          ]}
        >
          {subtitle}
        </Text>
      ) : null}
      {onRetry ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
          onPress={onRetry}
          style={[
            styles.retryBtn,
            isPrimary
              ? {
                  backgroundColor: Brand.colors.primary,
                  borderColor: theme.border,
                }
              : { borderColor: theme.border },
          ]}
        >
          <Text
            style={[
              styles.retryText,
              {
                color: isPrimary
                  ? Brand.colors.primaryForeground
                  : theme.text,
              },
            ]}
          >
            {retryLabel}
          </Text>
        </Pressable>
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
  title: {
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
