import { Ellipsis } from "lucide-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { StatusActions } from "@/components/home/StatusActions";
import { StatusMedia } from "@/components/home/StatusMedia";
import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { ExpandableText } from "@/components/shared/ExpandableText";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import type { useTheme } from "@/hooks/use-theme";
import type { StatusAuthor, StatusItem } from "@/types/chat";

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
  cachedVideoAspectRatio?: number;
  videoMuted: boolean;
  onAuthorPress: (author: StatusAuthor | undefined) => void;
  onHidePost: (post: StatusItem) => void;
  onOpenMenu: (item: StatusItem) => void;
  onToggleLike: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onToggleMute: () => void;
  onAudioPlaybackStart: (item: StatusItem) => void;
  onOpenMedia?: (item: StatusItem) => void;
  onVideoAspectRatio?: (postId: string, ratio: number) => void;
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
  cachedVideoAspectRatio,
  videoMuted,
  onAuthorPress,
  onHidePost,
  onOpenMenu,
  onToggleLike,
  onShare,
  onOpenComments,
  onToggleMute,
  onAudioPlaybackStart,
  onOpenMedia,
  onVideoAspectRatio,
}: StatusCardProps) {
  return (
    <View style={styles.postItem}>
      <View style={styles.postRow}>
        <Pressable
          accessibilityLabel={`View ${item.author?.name ?? "author"}'s profile`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => onAuthorPress(item.author)}
          style={styles.avatarRail}
        >
          <AvatarBadge
            uri={item.author?.avatarUrl}
            name={item.author?.name}
            size={42}
          />
        </Pressable>

        <View style={styles.postContent}>
          <View style={styles.postHeader}>
            <Pressable
              accessibilityLabel={`View ${item.author?.name ?? "author"}'s profile`}
              accessibilityRole="button"
              hitSlop={4}
              onPress={() => onAuthorPress(item.author)}
              style={styles.authorMeta}
            >
              <View style={styles.authorNameRow}>
                <Text
                  numberOfLines={1}
                  style={[styles.authorName, { color: theme.text }]}
                >
                  {item.author?.name}
                </Text>
                {item.author?.isVerified ? <VerifiedSeal size={15} /> : null}
                <Text
                  numberOfLines={1}
                  style={[
                    styles.authorUsername,
                    { color: theme.textSecondary },
                  ]}
                >
                  @{item.author?.username}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.authorTimestamp,
                    { color: theme.textSecondary },
                  ]}
                >
                  · {formatRelativeTime(item.createdAt)}
                </Text>
              </View>
            </Pressable>

            <Pressable
              accessibilityLabel="Post options"
              accessibilityRole="button"
              hitSlop={10}
              onPress={() => onOpenMenu(item)}
              style={styles.postMenuButton}
            >
              <Ellipsis size={22} color={theme.textSecondary} />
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

          {item.textContent ? (
            <ExpandableText
              text={item.textContent}
              textStyle={styles.captionText}
              theme={theme}
            />
          ) : null}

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
            cachedVideoAspectRatio={cachedVideoAspectRatio}
            videoMuted={videoMuted}
            onToggleMute={onToggleMute}
            onAudioPlaybackStart={onAudioPlaybackStart}
            onOpenMedia={onOpenMedia}
            onVideoAspectRatio={onVideoAspectRatio}
          />

          <StatusActions
            item={item}
            theme={theme}
            onToggleLike={onToggleLike}
            onOpenComments={onOpenComments}
            onShare={onShare}
          />
        </View>
      </View>

      <View style={[styles.postSeparator, { backgroundColor: theme.border }]} />
    </View>
  );
});

const styles = StyleSheet.create({
  postItem: {
    gap: 0,
    width: "100%",
  },
  postRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 3,
    paddingHorizontal: 10,
    paddingTop: 12,
    paddingBottom: 10,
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
    minHeight: 34,
    width: "100%",
  },
  postMenuButton: {
    alignItems: "center",
    flexShrink: 0,
    justifyContent: "center",
    minHeight: 34,
    minWidth: 34,
  },
  authorMeta: {
    flex: 1,
    minWidth: 0,
  },
  authorNameRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "nowrap",
    gap: 6,
    minWidth: 0,
  },
  authorName: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "700",
  },
  authorUsername: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "400",
  },
  authorTimestamp: {
    flexShrink: 0,
    fontSize: 12,
    fontWeight: "400",
  },
  suggestedRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 0,
  },
  suggestedLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  suggestedHideText: {
    fontSize: 11,
    fontWeight: "700",
    textDecorationLine: "underline",
  },
  captionText: {
    fontSize: 15,
    lineHeight: 20,
    paddingTop: 10,
    paddingBottom: 5,
  },
  postSeparator: {
    height: StyleSheet.hairlineWidth,
    marginTop: 2,
  },
});
