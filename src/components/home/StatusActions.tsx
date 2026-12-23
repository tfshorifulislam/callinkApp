import { Heart, MessageCircle, Repeat2 } from "lucide-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { useTheme } from "@/hooks/use-theme";
import type { StatusItem } from "@/types/chat";

type ThemeColors = ReturnType<typeof useTheme>;

export interface StatusActionsProps {
  item: StatusItem;
  theme: ThemeColors;
  onToggleLike: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
}

/**
 * Compact post action bar: Love toggle + count, Comments count, and Share.
 */
export const StatusActions = memo(function StatusActions({
  item,
  theme,
  onToggleLike,
  onOpenComments,
  onShare,
}: StatusActionsProps) {
  const reacted = Boolean(item.reactedByMe);
  const reactionCount = item.reactionCount ?? 0;
  const commentCount = item.commentCount ?? 0;

  return (
    <View style={styles.actionBar}>
      <Pressable
        accessibilityLabel={reacted ? "Remove love" : "Love post"}
        accessibilityRole="button"
        onPress={() => void onToggleLike(item)}
        style={({ pressed }) => [
          styles.actionBtn,
          { transform: [{ scale: pressed ? 0.88 : 1 }] },
        ]}
        hitSlop={8}
      >
        {reacted ? (
          <Heart size={20} color="#BFD535" fill="#BFD535" />
        ) : (
          <Heart size={20} color={theme.text} />
        )}
        {reactionCount > 0 ? (
          <Text style={[styles.actionCount, { color: theme.textSecondary }]}>
            {reactionCount}
          </Text>
        ) : null}
      </Pressable>

      <Pressable
        accessibilityLabel="View comments"
        accessibilityRole="button"
        onPress={() => onOpenComments(item)}
        hitSlop={8}
        style={styles.actionBtn}
      >
        <MessageCircle size={20} color={theme.text} />
        {commentCount > 0 ? (
          <Text style={[styles.actionCount, { color: theme.textSecondary }]}>
            {commentCount}
          </Text>
        ) : null}
      </Pressable>

      <Pressable
        accessibilityLabel="Share post"
        accessibilityRole="button"
        onPress={() => onShare(item)}
        hitSlop={8}
        style={styles.actionBtn}
      >
        <Repeat2 size={20} color={theme.text} />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  actionBar: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "flex-start",
    gap: 20,
    minHeight: 36,
    paddingTop: 4,
  },
  actionBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    justifyContent: "center",
    minHeight: 30,
    minWidth: 24,
  },
  actionCount: {
    fontSize: 13,
    fontWeight: "600",
    includeFontPadding: false,
  },
});
