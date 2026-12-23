import { memo } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

export interface ProfileHeaderProps {
  username: string;
}

/**
 * Minimal top header bar for Profile displaying the centered `@username`.
 */
export const ProfileHeader = memo(function ProfileHeader({
  username,
}: ProfileHeaderProps) {
  const theme = useTheme();

  return (
    <View style={styles.header}>
      <Text
        numberOfLines={1}
        style={[styles.headerUsername, { color: theme.text }]}
      >
        {username ? `@${username.replace(/^@/, "")}` : "Profile"}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  header: {
    alignItems: "center",
    justifyContent: "center",
    paddingBottom: 10,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  headerUsername: {
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: -0.2,
    textAlign: "center",
  },
});
