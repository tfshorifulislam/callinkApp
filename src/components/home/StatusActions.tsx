import {
  ChartBellCurve,
  Heart,
  MessageCircle,
  SendHorizontal,
} from "lucide-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { useTheme } from "@/hooks/use-theme";
import { withAlpha } from "@/constants/theme";
import { formatCompactCount } from "@/services/api/status-views";
import type { StatusItem } from "@/types/chat";

type ThemeColors = ReturnType<typeof useTheme>;

const ACTION_ICON_SIZE = 19;
const ACTION_ICON_STROKE_WIDTH = 1.85;

export interface StatusActionsProps {
  item: StatusItem;
  theme: ThemeColors;
  onToggleLike: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  /** Stack actions vertically (used for the Reels right-side action bar). */
  vertical?: boolean;
  /** Override the share button icon (Reels uses ExternalLink; Home Feed keeps SendHorizontal). */
  shareIcon?: ReactNode;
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
  vertical = false,
  shareIcon,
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
    <View style={[styles.actionBar, vertical && styles.actionBarVertical]}>
       <Pressable
        accessibilityLabel={reacted ? "Remove love" : "Love post"}
        accessibilityRole="button"
        onPress={() => void onToggleLike(item)}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          vertical && styles.actionBtnSurface,
          { transform: [{ scale: pressed ? 0.88 : 1 }] },
        ]}
        hitSlop={8}
      >
        {reacted ? (
          <Heart
            size={ACTION_ICON_SIZE}
            color={theme.primary}
            fill={theme.primary}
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
            {formatCompactCount(reactionCount)}
          </Text>
        ) : null}
      </Pressable>

      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={`${viewCount} ${viewCount === 1 ? "view" : "views"}`}
        style={[styles.actionBtn, vertical && styles.actionBtnVertical, vertical && styles.actionBtnSurface]}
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
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          vertical && styles.actionBtnSurface,
          pressed && styles.actionPressed,
        ]}
      >
        <MessageCircle
          size={ACTION_ICON_SIZE}
          color={theme.text}
          strokeWidth={ACTION_ICON_STROKE_WIDTH}
        />
        {commentCount > 0 ? (
          <Text style={[styles.actionCount, { color: theme.textSecondary }]}>
            {formatCompactCount(commentCount)}
          </Text>
        ) : null}
      </Pressable>

      <Pressable
        accessibilityLabel="Share post"
        accessibilityRole="button"
        onPress={() => onShare(item)}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          vertical && styles.actionBtnSurface,
          pressed && styles.actionPressed,
        ]}
      >
        {shareIcon ?? (
          <SendHorizontal
            size={ACTION_ICON_SIZE}
            color={theme.text}
            strokeWidth={ACTION_ICON_STROKE_WIDTH}
          />
        )}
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
    minHeight: 34,
    paddingTop: 10,
  },
   actionBarVertical: {
     alignItems: "center",
     flexDirection: "column",
     justifyContent: "center",
     gap: 14,
     paddingVertical: 10,
     paddingHorizontal: 8,
   },
  actionBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
    justifyContent: "center",
    minHeight: 30,
    minWidth: 22,
  },
   actionBtnVertical: {
     alignItems: "center",
     flexDirection: "column",
     gap: 6,
     justifyContent: "center",
     minHeight: 52,
     minWidth: 46,
   },
   actionBtnSurface: {
     backgroundColor: withAlpha('#000000', 0.45),
     borderRadius: 14,
     paddingVertical: 8,
     paddingHorizontal: 8,
   },
  actionCount: {
    fontSize: 13,
    fontVariant: ["tabular-nums"],
    fontWeight: "500",
    includeFontPadding: false,
  },
  actionPressed: {
    opacity: 0.55,
    transform: [{ scale: 0.92 }],
  },
});
