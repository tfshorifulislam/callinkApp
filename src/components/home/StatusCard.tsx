import { useRouter } from "expo-router";
import { ChevronRight, Ellipsis, RefreshCw } from "lucide-react-native";
import { memo, useCallback, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { PollCard } from "@/components/home/PollCard";
import { StatusActions } from "@/components/home/StatusActions";
import { FEED_AVATAR_CONTENT_GAP } from "@/components/home/StatusHeader";
import { StatusMedia } from "@/components/home/StatusMedia";
import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { ExpandableText } from "@/components/shared/ExpandableText";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { withAlpha } from "@/constants/theme";
import type { useTheme } from "@/hooks/use-theme";
import type { PollData, StatusAuthor, StatusItem } from "@/types/chat";

type ThemeColors = ReturnType<typeof useTheme>;

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  return new Date(iso).toLocaleDateString();
}

export interface StatusCardProps {
  item: StatusItem;
  theme: ThemeColors;
  isMine: boolean;
  localVideoUri?: string;
  localImageUri?: string;
  localAudioUri?: string;
  remoteVideoUrl?: string;
  remoteImageUrl?: string;
  remoteAudioUrl?: string;
  mediaUnavailableOffline: boolean;
  isActiveVideo: boolean;
  isActiveAudio: boolean;
  shouldMountVideo: boolean;
  isFeedActive?: boolean;
  cachedVideoAspectRatio?: number;
  videoMuted: boolean;
  onAuthorPress: (author: StatusAuthor | undefined) => void;
  onHidePost: (post: StatusItem) => void;
  onOpenMenu: (item: StatusItem) => void;
  onToggleLike: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onToggleSave?: (item: StatusItem) => void;
  onPressRepost?: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onToggleMute: () => void;
  onAudioPlaybackStart: (item: StatusItem) => void;
  onOpenMedia?: (item: StatusItem) => void;
  onVideoAspectRatio?: (postId: string, ratio: number) => void;
  onPollUpdated?: (statusId: string, updatedPoll: PollData) => void;
}

/**
 * Single feed post card. Memoized with derived primitive props so scroll-driven
 * active-video updates only re-render affected cards.
 */
export const StatusCard = memo(function StatusCard({
  item,
  theme,
  isMine,
  localVideoUri,
  localImageUri,
  localAudioUri,
  remoteVideoUrl,
  remoteImageUrl,
  remoteAudioUrl,
  mediaUnavailableOffline,
  isActiveVideo,
  isActiveAudio,
  shouldMountVideo,
  isFeedActive = true,
  cachedVideoAspectRatio,
  videoMuted,
  onAuthorPress,
  onHidePost,
  onOpenMenu,
  onToggleLike,
  onShare,
  onToggleSave,
  onPressRepost,
  onOpenComments,
  onToggleMute,
  onAudioPlaybackStart,
  onOpenMedia,
  onVideoAspectRatio,
  onPollUpdated,
}: StatusCardProps) {
  const router = useRouter();
  const relativeTime = useMemo(
    () => formatRelativeTime(item.createdAt),
    [item.createdAt],
  );

  const handlePressMention = useCallback(
    (mention: { id: string; username: string }) => {
      onAuthorPress({
        id: mention.id,
        name: mention.username,
        username: mention.username,
        avatarUrl: null,
      });
    },
    [onAuthorPress],
  );

  const isQuoteRepost = Boolean(item.repost?.quoteText);
  const isNormalRepost = Boolean(item.repost && !item.repost.quoteText);

  return (
    <View style={styles.postItem}>
      {isNormalRepost && item.repost ? (
        <Pressable
          accessibilityRole="button"
          onPress={() =>
            onAuthorPress({
              id: item.repost!.user.id,
              name: item.repost!.user.name,
              username: item.repost!.user.username,
              avatarUrl: item.repost!.user.avatarUrl,
            })
          }
          style={styles.repostBannerRow}
        >
          <RefreshCw size={13} color={theme.textSecondary} strokeWidth={2} />
          <Text
            numberOfLines={1}
            style={[styles.repostBannerText, { color: theme.textSecondary }]}
          >
            {item.repost.user.name} reposted
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.postRow}>
        <Pressable
          accessibilityLabel={`View ${item.author?.name ?? "author"}'s profile`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={() =>
            onAuthorPress(
              isQuoteRepost && item.repost
                ? {
                    id: item.repost.user.id,
                    name: item.repost.user.name,
                    username: item.repost.user.username,
                    avatarUrl: item.repost.user.avatarUrl,
                  }
                : item.author,
            )
          }
          style={({ pressed }) => [styles.avatarRail, pressed && styles.pressed]}
        >
          <AvatarBadge
            uri={
              isQuoteRepost && item.repost
                ? item.repost.user.avatarUrl
                : item.author?.avatarUrl
            }
            name={
              isQuoteRepost && item.repost
                ? item.repost.user.name
                : item.author?.name
            }
            size={38}
          />
        </Pressable>

        <View style={styles.postContent}>
          <View style={styles.postHeader}>
            <View style={styles.authorMeta}>
              <View style={styles.authorNameRow}>
                <Pressable
                  accessibilityLabel={`View ${item.author?.name ?? "author"}'s profile`}
                  accessibilityRole="button"
                  hitSlop={4}
                  onPress={() =>
                    onAuthorPress(
                      isQuoteRepost && item.repost
                        ? {
                            id: item.repost.user.id,
                            name: item.repost.user.name,
                            username: item.repost.user.username,
                            avatarUrl: item.repost.user.avatarUrl,
                          }
                        : item.author,
                    )
                  }
                  style={({ pressed }) => [
                    styles.authorNameTap,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.authorName, { color: theme.text }]}
                  >
                    {isQuoteRepost && item.repost
                      ? item.repost.user.name
                      : item.author?.name}
                  </Text>
                  {!isQuoteRepost && item.author?.isVerified ? (
                    <VerifiedSeal size={14} />
                  ) : null}
                </Pressable>
                {item.space ? (
                  <Pressable
                    accessibilityLabel={`Open Space ${item.space.name}`}
                    accessibilityRole="button"
                    hitSlop={4}
                    onPress={() =>
                      router.push(`/space/${item.space!.id}` as never)
                    }
                    style={({ pressed }) => [
                      styles.spaceTagTap,
                      pressed && styles.pressed,
                    ]}
                  >
                    <ChevronRight
                      size={13}
                      color={theme.textSecondary}
                      strokeWidth={2}
                    />
                    <Text
                      numberOfLines={1}
                      style={[styles.spaceTagName, { color: theme.primary }]}
                    >
                      {item.space.name}
                    </Text>
                  </Pressable>
                ) : null}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.authorTimestamp,
                    { color: theme.textSecondary },
                  ]}
                >
                  {relativeTime}
                </Text>
              </View>
            </View>

            <Pressable
              accessibilityLabel="Post options"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => onOpenMenu(item)}
              style={({ pressed }) => [
                styles.postMenuButton,
                pressed && styles.pressed,
              ]}
            >
              <Ellipsis size={16} strokeWidth={1.75} color={theme.textSecondary} />
            </Pressable>
          </View>

          {item.feedSource === "sponsored" ? (
            <View style={styles.suggestedRow}>
              <Text
                style={[styles.suggestedLabel, { color: theme.textSecondary }]}
              >
                Sponsored
              </Text>
            </View>
          ) : item.feedSource === "recommended" && !isMine ? (
            <View style={styles.suggestedRow}>
              <Text
                style={[styles.suggestedLabel, { color: theme.textSecondary }]}
              >
                Suggested for you
              </Text>
              <Pressable
                accessibilityLabel="Hide this suggested post"
                hitSlop={8}
                onPress={() => onHidePost(item)}
                style={({ pressed }) => (pressed ? styles.pressed : undefined)}
              >
                <Text
                  style={[
                    styles.suggestedHideText,
                    { color: theme.textSecondary },
                  ]}
                >
                  Hide
                </Text>
              </Pressable>
            </View>
          ) : null}

          {isQuoteRepost && item.repost?.quoteText ? (
            <>
              <Text style={[styles.captionText, { color: theme.text }]}>
                {item.repost.quoteText}
              </Text>
              <View
                style={[
                  styles.quotedCard,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: withAlpha(theme.border, 0.85),
                  },
                ]}
              >
                <Pressable
                  onPress={() => onAuthorPress(item.author)}
                  style={styles.quotedAuthorRow}
                >
                  <AvatarBadge
                    uri={item.author?.avatarUrl}
                    name={item.author?.name}
                    size={20}
                  />
                  <Text
                    numberOfLines={1}
                    style={[styles.quotedAuthorName, { color: theme.text }]}
                  >
                    {item.author?.name}
                  </Text>
                  {item.author?.isVerified ? <VerifiedSeal size={12} /> : null}
                </Pressable>
                {item.textContent ? (
                  <ExpandableText
                    text={item.textContent}
                    textStyle={styles.captionText}
                    mentionedUsers={item.mentionedUsers}
                    onPressMention={handlePressMention}
                    theme={theme}
                  />
                ) : null}
                {item.type !== "poll" ? (
                  <StatusMedia
                    item={item}
                    localVideoUri={localVideoUri}
                    localImageUri={localImageUri}
                    localAudioUri={localAudioUri}
                    remoteVideoUrl={remoteVideoUrl}
                    remoteImageUrl={remoteImageUrl}
                    remoteAudioUrl={remoteAudioUrl}
                    mediaUnavailableOffline={mediaUnavailableOffline}
                    isActiveVideo={isActiveVideo}
                    isActiveAudio={isActiveAudio}
                    shouldMountVideo={shouldMountVideo}
                    isFeedActive={isFeedActive}
                    cachedVideoAspectRatio={cachedVideoAspectRatio}
                    videoMuted={videoMuted}
                    onToggleMute={onToggleMute}
                    onAudioPlaybackStart={onAudioPlaybackStart}
                    onOpenMedia={onOpenMedia}
                    onVideoAspectRatio={onVideoAspectRatio}
                  />
                ) : null}
                {item.type === "poll" && item.poll ? (
                  <PollCard
                    poll={item.poll}
                    theme={theme}
                    isMine={isMine}
                    onPollUpdated={onPollUpdated}
                  />
                ) : null}
              </View>
            </>
          ) : (
            <>
              {item.textContent ? (
                <ExpandableText
                  text={item.textContent}
                  textStyle={styles.captionText}
                  mentionedUsers={item.mentionedUsers}
                  onPressMention={(mention) =>
                    onAuthorPress({
                      id: mention.id,
                      name: mention.username,
                      username: mention.username,
                      avatarUrl: null,
                    })
                  }
                  theme={theme}
                />
              ) : null}

              {item.type !== "poll" ? (
                <StatusMedia
                  item={item}
                  localVideoUri={localVideoUri}
                  localImageUri={localImageUri}
                  localAudioUri={localAudioUri}
                  remoteVideoUrl={remoteVideoUrl}
                  remoteImageUrl={remoteImageUrl}
                  remoteAudioUrl={remoteAudioUrl}
                  mediaUnavailableOffline={mediaUnavailableOffline}
                  isActiveVideo={isActiveVideo}
                  isActiveAudio={isActiveAudio}
                  shouldMountVideo={shouldMountVideo}
                  isFeedActive={isFeedActive}
                  cachedVideoAspectRatio={cachedVideoAspectRatio}
                  videoMuted={videoMuted}
                  onToggleMute={onToggleMute}
                  onAudioPlaybackStart={onAudioPlaybackStart}
                  onOpenMedia={onOpenMedia}
                  onVideoAspectRatio={onVideoAspectRatio}
                />
              ) : null}
              {item.type === "poll" && item.poll ? (
                <PollCard
                  poll={item.poll}
                  theme={theme}
                  isMine={isMine}
                  onPollUpdated={onPollUpdated}
                />
              ) : null}
            </>
          )}

          <StatusActions
            item={item}
            theme={theme}
            onToggleLike={onToggleLike}
            onOpenComments={onOpenComments}
            onShare={onShare}
            onToggleSave={onToggleSave}
            onPressRepost={onPressRepost}
          />
        </View>
      </View>
      <View
        style={[
          styles.postDivider,
          { backgroundColor: withAlpha(theme.border, 0.7) },
        ]}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  postItem: {
    gap: 0,
    width: "100%",
  },
  postDivider: {
    height: StyleSheet.hairlineWidth,
    width: "100%",
  },
  postRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: FEED_AVATAR_CONTENT_GAP,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 14,
  },
  avatarRail: {
    flexShrink: 0,
    paddingTop: 1,
  },
  postContent: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  postHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minHeight: 20,
    width: "100%",
  },
  postMenuButton: {
    alignItems: "center",
    borderRadius: 12,
    flexShrink: 0,
    height: 22,
    justifyContent: "center",
    marginRight: -6,
    width: 26,
  },
  authorMeta: {
    flex: 1,
    minWidth: 0,
  },
  authorNameRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "nowrap",
    gap: 5,
    minWidth: 0,
  },
  authorNameTap: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 4,
    minWidth: 0,
  },
  spaceTagTap: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 2,
    minWidth: 0,
  },
  spaceTagName: {
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: "600",
    lineHeight: 19,
  },
  authorName: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: -0.25,
    lineHeight: 19,
  },
  authorTimestamp: {
    flexShrink: 0,
    fontSize: 12,
    fontWeight: "400",
    lineHeight: 16.8,
  },
  suggestedRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 2,
  },
  suggestedLabel: {
    fontSize: 12,
    fontWeight: "500",
  },
  suggestedHideText: {
    fontSize: 12,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  captionText: {
    fontSize: 15,
    fontWeight: "400",
    letterSpacing: -0.1,
    lineHeight: 21,
    paddingTop: 1,
    paddingBottom: 2,
  },
  pressed: {
    opacity: 0.6,
  },
  repostBannerRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    paddingLeft: 44,
    paddingRight: 16,
    paddingTop: 12,
  },
  repostBannerText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  quotedCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
    padding: 12,
  },
  quotedAuthorRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    marginBottom: 4,
  },
  quotedAuthorName: {
    fontSize: 13.5,
    fontWeight: "600",
  },
});

