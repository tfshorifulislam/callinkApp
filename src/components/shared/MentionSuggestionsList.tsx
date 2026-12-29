import { memo } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { useTheme } from "@/hooks/use-theme";
import type { PublicUser } from "@/types/chat";

type MentionSuggestionsListProps = {
  suggestions: PublicUser[];
  onSelect: (user: PublicUser) => void;
};

export const MentionSuggestionsList = memo(function MentionSuggestionsList({
  suggestions,
  onSelect,
}: MentionSuggestionsListProps) {
  const theme = useTheme();
  if (suggestions.length === 0) return null;

  return (
    <View
      style={[
        styles.box,
        {
          backgroundColor: theme.card,
          borderColor: theme.border,
        },
      ]}
    >
      <ScrollView
        keyboardShouldPersistTaps="always"
        nestedScrollEnabled
        style={styles.scroll}
      >
        {suggestions.map((user) => (
          <Pressable
            key={user.id}
            accessibilityRole="button"
            accessibilityLabel={`Mention ${user.name} (@${user.username})`}
            onPress={() => onSelect(user)}
            style={({ pressed }) => [
              styles.row,
              { borderBottomColor: theme.border },
              pressed && { backgroundColor: theme.backgroundElement },
            ]}
          >
            <AvatarBadge uri={user.avatarUrl} name={user.name} size={30} />
            <View style={styles.meta}>
              <View style={styles.nameRow}>
                <Text
                  numberOfLines={1}
                  style={[styles.name, { color: theme.text }]}
                >
                  {user.name}
                </Text>
                {user.isVerified ? <VerifiedSeal size={13} /> : null}
              </View>
              <Text
                numberOfLines={1}
                style={[styles.username, { color: theme.textSecondary }]}
              >
                @{user.username}
              </Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  box: {
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 6,
    maxHeight: 190,
    overflow: "hidden",
  },
  scroll: {
    maxHeight: 190,
  },
  row: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  meta: {
    flex: 1,
    minWidth: 0,
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
  },
  name: {
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: "600",
  },
  username: {
    fontSize: 12,
  },
});
