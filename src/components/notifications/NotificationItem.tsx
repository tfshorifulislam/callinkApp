import { SymbolView } from "expo-symbols";
import { memo, useCallback, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { ManagedRemoteImage } from "@/components/shared/ManagedRemoteImage";
import { useTheme } from "@/hooks/use-theme";
import {
  followUser,
  showFollowErrorAlert,
  unfollowUser,
} from "@/services/api/follows.api";
import { resolveStatusMediaUrl } from "@/services/api/statuses.api";
import type { AppNotification } from "@/store/api/baseApi";

type NotificationThemeColors = ReturnType<typeof useTheme>;

function formatRelativeTime(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const diffMs = Date.now() - time;
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(time).toLocaleDateString();
}

function NotificationThumbnail({
  status,
  theme,
}: {
  status: AppNotification["status"];
  theme: NotificationThemeColors;
}) {
  if (!status) {
    return (
      <View
        style={[
          styles.thumb,
          styles.thumbFallback,
          { backgroundColor: theme.backgroundElement, borderColor: theme.border },
        ]}
      >
        <SymbolView
          name={{ ios: "photo", android: "image", web: "image" }}
          size={18}
          tintColor={theme.textSecondary}
        />
      </View>
    );
  }

  const thumbUri = resolveStatusMediaUrl(
    status.thumbnailUrl || (status.type === "image" ? status.mediaUrl : null),
  );
  if (thumbUri) {
    return (
      <ManagedRemoteImage
        cacheKey={`status-image:${status.id}`}
        url={thumbUri}
        scope="status"
        style={styles.thumb}
      />
    );
  }

  if (status.type === "video" || status.type === "audio") {
    return (
      <View
        style={[
          styles.thumb,
          styles.thumbFallback,
          { backgroundColor: theme.backgroundElement, borderColor: theme.border },
        ]}
      >
        <SymbolView
          name={
            status.type === "audio"
              ? { ios: "headphones", android: "headphones", web: "headphones" }
              : { ios: "play.fill", android: "play_arrow", web: "play_arrow" }
          }
          size={18}
          tintColor={theme.text}
        />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.thumb,
        styles.thumbFallback,
        { backgroundColor: theme.backgroundElement, borderColor: theme.border },
      ]}
    >
      <Text numberOfLines={3} style={[styles.thumbText, { color: theme.text }]}>
        {status.text?.trim() || "Status"}
      </Text>
    </View>
  );
}

export interface NotificationItemProps {
  item: AppNotification;
  theme: NotificationThemeColors;
  onItemPress: (item: AppNotification) => void;
  onOpenActorProfile: (item: AppNotification) => void;
  onOpenPost: (item: AppNotification) => void;
}

/**
 * Single notification row displaying actor avatar/name, action label, unread
 * indicator, timestamp, and optional post thumbnail shortcut.
 */
export const NotificationItem = memo(function NotificationItem({
  item,
  theme,
  onItemPress,
  onOpenActorProfile,
  onOpenPost,
}: NotificationItemProps) {
  const unread = !item.readAt;
  const actorName = item.actor?.name || "Someone";
  const isFollowNotif =
    item.type === "follow" || item.type === "follow_back";
  const [isFollowing, setIsFollowing] = useState(
    () => Boolean(item.isFollowingActor),
  );
  const [prevPropFollowing, setPrevPropFollowing] = useState(
    item.isFollowingActor,
  );
  if (item.isFollowingActor !== prevPropFollowing) {
    setPrevPropFollowing(item.isFollowingActor);
    setIsFollowing(Boolean(item.isFollowingActor));
  }
  const [actingFollow, setActingFollow] = useState(false);
  const actingFollowRef = useRef(false);

  const handleFollowToggle = useCallback(() => {
    const actorId = item.actor?.id;
    if (!actorId || actingFollowRef.current) return;

    const wasFollowing = isFollowing;
    actingFollowRef.current = true;
    setActingFollow(true);
    setIsFollowing(!wasFollowing);

    void (async () => {
      try {
        const res = wasFollowing
          ? await unfollowUser(actorId)
          : await followUser(actorId);
        setIsFollowing(res.isFollowing);
      } catch (err) {
        setIsFollowing(wasFollowing);
        showFollowErrorAlert(err, wasFollowing);
      } finally {
        actingFollowRef.current = false;
        setActingFollow(false);
      }
    })();
  }, [isFollowing, item.actor?.id]);
  const actionText =
    item.type === "follow"
      ? "started following you"
      : item.type === "follow_back"
        ? "followed you back"
        : item.type === "status_like"
          ? "liked your status"
          : item.type === "post_comment"
            ? "commented on your status"
            : item.type === "comment_reply"
              ? "replied to your comment"
              : item.type === "comment_mention"
                ? "mentioned you in a comment"
                : item.type === "post_mention"
                  ? "mentioned you in a post"
                  : item.type === "post_repost"
                    ? "reposted your post"
                    : item.type === "post_quote_repost"
                      ? "quoted your post"
                      : "reacted to your status";
  const subText = item.actor?.username
    ? `@${item.actor.username} ${actionText}`
    : actionText;

  return (
    <View
      style={[
        styles.rowCard,
        {
          backgroundColor: unread ? theme.backgroundSelected : theme.card,
          borderColor: theme.border,
        },
      ]}
    >
      <Pressable
        accessibilityLabel={`View profile of ${actorName}`}
        accessibilityRole="button"
        hitSlop={4}
        onPress={() => onOpenActorProfile(item)}
      >
        <AvatarBadge uri={item.actor?.avatarUrl} name={actorName} size={44} />
      </Pressable>
      <Pressable
        accessibilityLabel={`${actorName} ${subText}`}
        accessibilityRole="button"
        onPress={() => onItemPress(item)}
        style={({ pressed }) => [
          styles.meta,
          pressed && unread ? styles.pressed : null,
        ]}
      >
        <View style={styles.nameRow}>
          <Pressable
            accessibilityLabel={`View profile of ${actorName}`}
            accessibilityRole="button"
            hitSlop={2}
            onPress={() => onOpenActorProfile(item)}
          >
            <Text numberOfLines={1} style={[styles.name, { color: theme.text }]}>
              {actorName}
            </Text>
          </Pressable>
          {unread ? (
            <View
              style={[
                styles.unreadDot,
                { backgroundColor: theme.primary },
              ]}
            />
          ) : null}
        </View>
        <View style={styles.subRow}>
          <Text style={[styles.sub, { color: theme.textSecondary }]}>
            {actionText}
          </Text>
        </View>
        <Text style={[styles.time, { color: theme.textSecondary }]}>
          {formatRelativeTime(item.createdAt)}
        </Text>
      </Pressable>
      {isFollowNotif && item.actor?.id ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isFollowing ? "Following" : "Follow Back"}
          disabled={actingFollow}
          onPress={handleFollowToggle}
          style={({ pressed }) => [
            styles.followBtn,
            {
              backgroundColor: isFollowing
                ? theme.backgroundElement
                : theme.primary,
              borderColor: isFollowing ? theme.border : theme.primary,
              opacity: actingFollow ? 0.65 : pressed ? 0.8 : 1,
            },
          ]}
        >
          {actingFollow ? (
            <ActivityIndicator
              size="small"
              color={isFollowing ? theme.text : theme.primaryForeground}
            />
          ) : (
            <Text
              style={[
                styles.followBtnText,
                {
                  color: isFollowing ? theme.text : theme.primaryForeground,
                },
              ]}
            >
              {isFollowing ? "Following" : "Follow Back"}
            </Text>
          )}
        </Pressable>
      ) : isFollowNotif ? null : item.status?.id ? (
        <Pressable
          accessibilityLabel="Open post"
          accessibilityRole="button"
          onPress={() => onOpenPost(item)}
        >
          <NotificationThumbnail status={item.status} theme={theme} />
        </Pressable>
      ) : (
        <NotificationThumbnail status={item.status} theme={theme} />
      )}
    </View>
  );
});

/**
 * Placeholder skeleton shown while the initial notifications page loads.
 */
export function NotificationSkeletonList() {
  const theme = useTheme();

  return (
    <View style={styles.skeletonList}>
      {Array.from({ length: 6 }).map((_, index) => (
        <View
          key={index}
          style={[
            styles.rowCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <View
            style={[
              styles.skeletonAvatar,
              { backgroundColor: theme.backgroundElement },
            ]}
          />
          <View style={styles.skeletonMeta}>
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: "55%" },
              ]}
            />
            <View
              style={[
                styles.skeletonBar,
                { backgroundColor: theme.backgroundElement, width: "35%" },
              ]}
            />
          </View>
          <View
            style={[
              styles.skeletonThumb,
              { backgroundColor: theme.backgroundElement },
            ]}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  rowCard: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  meta: {
    flex: 1,
    flexShrink: 1,
    gap: 2,
    minWidth: 0,
  },
  nameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  name: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "700",
  },
  unreadDot: {
    borderRadius: 999,
    height: 8,
    width: 8,
  },
  sub: {
    flex: 1,
    flexShrink: 1,
    fontSize: 13,
  },
  subRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    minWidth: 0,
  },
  pressed: {
    opacity: 0.85,
  },
  time: {
    fontSize: 11,
    fontWeight: "600",
  },
  thumb: {
    borderRadius: 10,
    height: 44,
    width: 44,
  },
  thumbFallback: {
    alignItems: "center",
    borderWidth: 1,
    justifyContent: "center",
    overflow: "hidden",
    paddingHorizontal: 4,
  },
  thumbText: {
    fontSize: 9,
    fontWeight: "600",
    textAlign: "center",
  },
  skeletonList: {
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 4,
  },
  skeletonAvatar: {
    borderRadius: 22,
    height: 44,
    width: 44,
  },
  skeletonMeta: {
    flex: 1,
    gap: 8,
  },
  skeletonBar: {
    borderRadius: 999,
    height: 10,
  },
  skeletonThumb: {
    borderRadius: 10,
    height: 44,
    width: 44,
  },
  followBtn: {
    minWidth: 96,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  followBtnText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
});
