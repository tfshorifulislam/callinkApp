import {
  ChartBellCurve,
  Heart,
  MessageCircle,
  SendHorizontal,
} from "lucide-react-native";
import { memo, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { withAlpha } from "@/constants/theme";
import type { useTheme } from "@/hooks/use-theme";
import { formatCompactCount } from "@/services/api/status-views";
import type { StatusItem } from "@/types/chat";

type ThemeColors = ReturnType<typeof useTheme>;

const ACTION_ICON_SIZE = 24;
const ACTION_ICON_STROKE_WIDTH = 2;

export interface StatusActionsProps {
  item: StatusItem;
  theme: ThemeColors;
  onToggleLike: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  /** Stack actions vertically (used for the Reels right-side action bar). */
  vertical?: boolean;
  /** Override the share button icon (Reels uses a custom share icon; Home Feed keeps SendHorizontal). */
  shareIcon?: ReactNode;
  /** Use white on-media colors with subtle text shadow for dark video overlays (Reels). */
  onMedia?: boolean;
  /** Hide the view count item (Reels uses Avatar+Follow, Like, Comment, Share). */
  hideViews?: boolean;
  /** Override action icon size. */
  iconSize?: number;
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
  onMedia = false,
  hideViews = false,
  iconSize = ACTION_ICON_SIZE,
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
  const iconColor = onMedia ? theme.onMedia : theme.text;
  const countColor = onMedia
    ? withAlpha(theme.onMedia, 0.92)
    : theme.textSecondary;
  const countShadowStyle = onMedia ? styles.onMediaCountShadow : undefined;

  return (
    <View style={[styles.actionBar, vertical && styles.actionBarVertical]}>
      <Pressable
        accessibilityLabel={reacted ? "Remove love" : "Love post"}
        accessibilityRole="button"
        onPress={() => void onToggleLike(item)}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          { transform: [{ scale: pressed ? 0.88 : 1 }] },
        ]}
        hitSlop={8}
      >
        {reacted ? (
          <Heart
            size={iconSize}
            color={theme.primary}
            fill={theme.primary}
            strokeWidth={ACTION_ICON_STROKE_WIDTH}
          />
        ) : (
          <Heart
            size={iconSize}
            color={iconColor}
            strokeWidth={ACTION_ICON_STROKE_WIDTH}
          />
        )}
        {reactionCount > 0 ? (
          <Text
            style={[
              styles.actionCount,
              vertical && styles.actionCountVertical,
              countShadowStyle,
              { color: countColor },
            ]}
          >
            {formatCompactCount(reactionCount)}
          </Text>
        ) : null}
      </Pressable>

      {!hideViews ? (
        <View
          accessible
          accessibilityRole="text"
          accessibilityLabel={`${viewCount} ${viewCount === 1 ? "view" : "views"}`}
          style={[styles.actionBtn, vertical && styles.actionBtnVertical]}
        >
          <ChartBellCurve
            size={iconSize}
            color={iconColor}
            strokeWidth={ACTION_ICON_STROKE_WIDTH}
          />
          {viewCount > 0 ? (
            <Text
              style={[
                styles.actionCount,
                vertical && styles.actionCountVertical,
                countShadowStyle,
                { color: countColor },
              ]}
            >
              {formatCompactCount(viewCount)}
            </Text>
          ) : null}
        </View>
      ) : null}

      <Pressable
        accessibilityLabel="View comments"
        accessibilityRole="button"
        onPress={() => onOpenComments(item)}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          pressed && styles.actionPressed,
        ]}
      >
        <MessageCircle
          size={iconSize}
          color={iconColor}
          strokeWidth={ACTION_ICON_STROKE_WIDTH}
        />
        {commentCount > 0 ? (
          <Text
            style={[
              styles.actionCount,
              vertical && styles.actionCountVertical,
              countShadowStyle,
              { color: countColor },
            ]}
          >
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
          pressed && styles.actionPressed,
        ]}
      >
        {shareIcon ?? (
          <SendHorizontal
            size={iconSize}
            color={iconColor}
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
    gap: 18,
    paddingVertical: 4,
    paddingHorizontal: 4,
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
    gap: 4,
    justifyContent: "center",
    minHeight: 48,
    minWidth: 48,
  },
  actionCount: {
    fontSize: 11,
    fontVariant: ["tabular-nums"],
    fontWeight: "600",
    includeFontPadding: false,
  },
  actionCountVertical: {
    fontSize: 12,
    textAlign: "center",
  },
  onMediaCountShadow: {
    textShadowColor: "rgba(0, 0, 0, 0.55)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  actionPressed: {
    opacity: 0.55,
    transform: [{ scale: 0.92 }],
  },
});
