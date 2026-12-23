import {
  ChartBellCurve,
  Heart,
  MessageCircle,
  Repeat2,
} from "lucide-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { useTheme } from "@/hooks/use-theme";
import { formatCompactCount } from "@/services/api/status-views";
import type { StatusItem } from "@/types/chat";

type ThemeColors = ReturnType<typeof useTheme>;

const ACTION_ICON_SIZE = 18;
const ACTION_ICON_STROKE_WIDTH = 1.9;

export interface StatusActionsProps {
  item: StatusItem;
  theme: ThemeColors;
  onToggleLike: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
}

/**
 * Compact post action bar: Love toggle + count, Unique Views counter,
 * Comments count, and Share.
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
  const viewCount =
    typeof item.viewCount === "number" &&
    Number.isFinite(item.viewCount) &&
    item.viewCount > 0
      ? Math.floor(item.viewCount)
      : 0;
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
          <Heart
            size={ACTION_ICON_SIZE}
            color="#BFD535"
            fill="#BFD535"
            strokeWidth={ACTION_ICON_STROKE_WIDTH}
          />
        ) : (
          <Heart
            size={ACTION_ICON_SIZE}
            color={theme.text}
            strokeWidth={ACTION_ICON_STROKE_WIDTH}
          />
        )}
        {reactionCount > 0 ? (
          <Text style={[styles.actionCount, { color: theme.textSecondary }]}>
            {reactionCount}
          </Text>
        ) : null}
      </Pressable>

      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={`${viewCount} ${viewCount === 1 ? "view" : "views"}`}
        style={styles.actionBtn}
      >
        <ChartBellCurve
          size={ACTION_ICON_SIZE}
          color={theme.text}
          strokeWidth={ACTION_ICON_STROKE_WIDTH}
        />
        {viewCount > 0 ? (
          <Text style={[styles.actionCount, { color: theme.textSecondary }]}>
            {formatCompactCount(viewCount)}
          </Text>
        ) : null}
      </View>

      <Pressable
        accessibilityLabel="View comments"
        accessibilityRole="button"
        onPress={() => onOpenComments(item)}
        hitSlop={8}
        style={styles.actionBtn}
      >
        <MessageCircle
          size={ACTION_ICON_SIZE}
          color={theme.text}
          strokeWidth={ACTION_ICON_STROKE_WIDTH}
        />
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
        <Repeat2
          size={ACTION_ICON_SIZE}
          color={theme.text}
          strokeWidth={ACTION_ICON_STROKE_WIDTH}
        />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  actionBar: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "flex-start",
    gap: 16,
    minHeight: 32,
    paddingTop: 2,
  },
  actionBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 3,
    justifyContent: "center",
    minHeight: 30,
    minWidth: 20,
  },
  actionCount: {
    fontSize: 12,
    fontWeight: "600",
    includeFontPadding: false,
  },
});
