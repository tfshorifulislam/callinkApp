import {
  Bookmark,
  Heart,
  MessageCircle,
  RefreshCw,
  SendHorizontal,
} from "lucide-react-native";
import { memo, useCallback, useRef, type ReactNode } from "react";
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
  /** Disable all action buttons (used for read-only external videos). */
  disabled?: boolean;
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
  disabled = false,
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

  const handlePressLike = useCallback(() => {
    if (!reacted) {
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
    void onToggleLike(item);
  }, [heartScale, item, onToggleLike, reacted]);

  const handlePressComments = useCallback(() => {
    onOpenComments(item);
  }, [item, onOpenComments]);

  const handlePressRepostAction = useCallback(() => {
    onPressRepost?.(item);
  }, [item, onPressRepost]);

  const handlePressShare = useCallback(() => {
    onShare(item);
  }, [item, onShare]);

  const handlePressSave = useCallback(() => {
    onToggleSave?.(item);
  }, [item, onToggleSave]);

  return (
    <View
      style={[
        styles.actionBar,
        vertical && styles.actionBarVertical,
        disabled && styles.actionBarDisabled,
      ]}
    >
      <Pressable
        accessibilityLabel={reacted ? "Remove love" : "Love post"}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={disabled ? undefined : handlePressLike}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          !disabled && { transform: [{ scale: pressed ? 0.88 : 1 }] },
        ]}
        hitSlop={8}
      >
        <Animated.View style={{ transform: [{ scale: heartScale }] }}>
          {reacted ? (
            <Heart
              size={iconSize}
              color={theme.likeActive}
              fill={theme.likeActive}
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
              { color: reacted ? theme.likeActive : countColor },
            ]}
          >
            {formatCompactCount(reactionCount)}
          </Text>
        ) : null}
      </Pressable>

      <Pressable
        accessibilityLabel="View comments"
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={disabled ? undefined : handlePressComments}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          !disabled && pressed && styles.actionPressed,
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
        accessibilityState={{ selected: reposted, disabled }}
        disabled={disabled || !onPressRepost}
        onPress={disabled ? undefined : handlePressRepostAction}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          !disabled && pressed && styles.actionPressed,
        ]}
      >
        <RefreshCw
          size={iconSize}
          color={reposted ? theme.repostActive : iconColor}
          strokeWidth={strokeWidth}
        />
        {repostCount > 0 ? (
          <Text
            style={[
              styles.actionCount,
              vertical && styles.actionCountVertical,
              countShadowStyle,
              { color: reposted ? theme.repostActive : countColor },
            ]}
          >
            {formatCompactCount(repostCount)}
          </Text>
        ) : null}
      </Pressable>

      <Pressable
        accessibilityLabel="Share post"
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={disabled ? undefined : handlePressShare}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          !disabled && pressed && styles.actionPressed,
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
        accessibilityState={{ selected: saved, disabled }}
        disabled={disabled || !onToggleSave}
        onPress={disabled ? undefined : handlePressSave}
        hitSlop={8}
        style={({ pressed }) => [
          styles.actionBtn,
          vertical && styles.actionBtnVertical,
          !disabled && pressed && styles.actionPressed,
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
    flexWrap: "nowrap",
    justifyContent: "space-between",
    minHeight: 36,
    paddingHorizontal: 2,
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
  actionBarDisabled: {
    opacity: 0.42,
  },
  actionBtn: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
    minHeight: 34,
    minWidth: 36,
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
    fontWeight: "400",
    includeFontPadding: false,
    letterSpacing: -0.1,
    lineHeight: 18.2,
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
