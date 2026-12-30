import {
  Bookmark,
  Heart,
  MessageCircle,
  RefreshCw,
  SendHorizontal,
} from "lucide-react-native";
import { memo, useEffect, useRef, type ReactNode } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";

import { withAlpha } from "@/constants/theme";
import type { useTheme } from "@/hooks/use-theme";
import { formatCompactCount } from "@/utils/format-count";
import type { StatusItem } from "@/types/chat";

type ThemeColors = ReturnType<typeof useTheme>;

const ACTION_ICON_SIZE = 19;
const ACTION_ICON_STROKE_WIDTH = 1.75;

export interface StatusActionsProps {
  item: StatusItem;
  theme: ThemeColors;
  onToggleLike: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onToggleSave?: (item: StatusItem) => void;
  onPressRepost?: (item: StatusItem) => void;
  /** Stack actions vertically (used for the Reels right-side action bar). */
  vertical?: boolean;
  /** Override the share button icon (Reels uses a custom share icon; Home Feed keeps SendHorizontal). */
  shareIcon?: ReactNode;
  /** Use white on-media colors with subtle text shadow for dark video overlays (Reels). */
  onMedia?: boolean;
  /** Override action icon size. */
  iconSize?: number;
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
  onToggleSave,
  onPressRepost,
  vertical = false,
  shareIcon,
  onMedia = false,
  iconSize = ACTION_ICON_SIZE,
}: StatusActionsProps) {
  const reacted = Boolean(item.reactedByMe);
  const saved = Boolean(item.savedByMe);
  const reposted = Boolean(item.repostedByMe);
  const repostCount = item.repostCount ?? 0;
  const reactionCount = item.reactionCount ?? 0;
  const commentCount = item.commentCount ?? 0;
  const iconColor = onMedia ? theme.onMedia : theme.text;
  const countColor = onMedia
    ? withAlpha(theme.onMedia, 0.92)
    : theme.textSecondary;
  const countShadowStyle = onMedia ? styles.onMediaCountShadow : undefined;
  const strokeWidth = ACTION_ICON_STROKE_WIDTH;
  const heartScale = useRef(new Animated.Value(1)).current;
  const prevReactedRef = useRef(reacted);

  useEffect(() => {
    if (reacted && !prevReactedRef.current) {
      Animated.sequence([
        Animated.timing(heartScale, {
          toValue: 1.2,
          duration: 110,
          useNativeDriver: true,
        }),
        Animated.spring(heartScale, {
          toValue: 1,
          friction: 5,
          tension: 180,
          useNativeDriver: true,
        }),
      ]).start();
    }
    prevReactedRef.current = reacted;
  }, [heartScale, reacted]);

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
        <Animated.View style={{ transform: [{ scale: heartScale }] }}>
          {reacted ? (
            <Heart
              size={iconSize}
              color={theme.primary}
              fill={theme.primary}
              strokeWidth={strokeWidth}
            />
          ) : (
            <Heart size={iconSize} color={iconColor} strokeWidth={strokeWidth} />
          )}
        </Animated.View>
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
          strokeWidth={strokeWidth}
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
        accessibilityLabel={reposted ? "Undo repost" : "Repost"}
        accessibilityRole="button"
        accessibilityState={{ selected: reposted }}
        disabled={!onPressRepost}
        onPress={() => onPressRepost?.(item)}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          pressed && styles.actionPressed,
        ]}
      >
        <RefreshCw
          size={iconSize}
          color={reposted ? theme.primary : iconColor}
          strokeWidth={reposted ? 2.15 : strokeWidth}
        />
        {repostCount > 0 ? (
          <Text
            style={[
              styles.actionCount,
              vertical && styles.actionCountVertical,
              countShadowStyle,
              { color: reposted ? theme.primary : countColor },
            ]}
          >
            {formatCompactCount(repostCount)}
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
            strokeWidth={strokeWidth}
          />
        )}
      </Pressable>

      <Pressable
        accessibilityLabel={saved ? "Unsave post" : "Save post"}
        accessibilityRole="button"
        accessibilityState={{ selected: saved }}
        disabled={!onToggleSave}
        onPress={() => onToggleSave?.(item)}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          !vertical && styles.saveBtnRight,
          pressed && styles.actionPressed,
        ]}
      >
        <Bookmark
          size={iconSize}
          color={saved ? theme.primary : iconColor}
          fill={saved ? theme.primary : "none"}
          strokeWidth={strokeWidth}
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
    gap: 20,
    minHeight: 32,
    paddingTop: 10,
    width: "100%",
  },
  actionBarVertical: {
    alignItems: "center",
    flexDirection: "column",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 0,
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
    gap: 2,
    justifyContent: "center",
    minHeight: 36,
    minWidth: 44,
  },
  actionCount: {
    fontSize: 13,
    fontVariant: ["tabular-nums"],
    fontWeight: "500",
    includeFontPadding: false,
    letterSpacing: -0.1,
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
  saveBtnRight: {
    marginLeft: "auto",
  },
});
