import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import {
  Bell,
  EllipsisVertical,
  ExternalLink,
  Heart,
  MessageSquareMore,
  Search,
  User,
} from "lucide-react-native";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { ManagedRemoteImage } from "@/components/shared/ManagedRemoteImage";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import { StatusVideoPlayer } from "@/components/shared/video/StatusVideoPlayer";
import { ExpandableText } from "@/components/shared/ExpandableText";
import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import { useNavBarScrollHandler } from "@/components/shared/navigation/NavBarVisibility";
import { useMutualUnread } from "@/providers/mutual-unread-provider";
import { useNotifications } from "@/providers/notifications-provider";
import { recordAdClick, recordAdImpression } from "@/services/api/ads.api";
import { ApiError } from "@/services/api/client";
import { getPersonalizedFeed, hideFeedPost } from "@/services/api/feed.api";
import {
  acceptMutualRequest,
  cancelMutualRequest,
  getApproachingMutualLimitWarnings,
  getFriendshipRateLimitMessage,
  getFriendshipStatus,
  MUTUAL_WEEKLY_APPROACHING_MESSAGE,
  sendMutualRequest,
  unmutualUser,
  usageFromRateLimitSummary,
  type FriendshipStatusKind,
  type MutualRateLimitSummary,
  type MutualSendUsage,
} from "@/services/api/friendships.api";
import {
  deleteStatus,
  getActiveDaySummary,
  getPublicStatuses,
  getStatusById,
  markStatusViewed,
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from "@/services/api/statuses.api";
import { blockUser, reportUser } from "@/services/api/users.api";
import {
  cacheMediaFile,
  getCachedMediaUri,
  getMemoryCachedFeed,
  getMemoryCachedFriendshipStatuses,
  getMemoryCachedJson,
  getMemoryCachedProfile,
  isNetworkError,
  loadCachedFeed,
  loadCachedFriendshipStatuses,
  loadCachedProfile,
  loadViewedDayIds,
  runDeduped,
  saveCachedFeed,
  saveCachedFriendshipStatuses,
  saveViewedDayIds,
  setCachedMediaInUse,
  setMemoryCachedJson,
  type CachedFriendshipStatuses,
} from "@/services/cache/offline-cache";
import { getSocket, SOCKET_EVENTS } from "@/services/socket";
import type { Chat, PublicUser, StatusAuthor, StatusItem } from "@/types/chat";
import { DayComposerModal } from "./DayComposerModal";
import { buildDayGroups, DayStoryStrip, type DayGroup } from "./DayStoryStrip";
import { DayStoryViewer } from "./DayStoryViewer";
import { PostCommentsModal } from "./PostCommentsModal";
import { ShareStatusModal } from "./ShareStatusModal";
import { StatusMusicBadge } from "./StatusMusicBadge";
import { StatusUserSearchModal } from "./StatusUserSearchModal";

const FEED_PAGE_SIZE = 20;
const FEED_VIDEO_BUFFER_SECONDS = 15;

function statusImageKey(statusId: string): string {
  return `status-image:${statusId}`;
}

function statusVideoKey(statusId: string): string {
  return `status-video:${statusId}`;
}

const FEED_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 60 };

type MenuAnchorNode = {
  measureInWindow: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
};

/**
 * Per-author friendship state for the post-header Mutual button.
 * `"error"` means the status load failed (button falls back to "Mutual"
 * and the load is retried on the next feed change); `undefined` in the
 * cache map means the status has not loaded yet.
 */
type PostFriendshipStatus = FriendshipStatusKind | "error";

type PostFriendshipEntry = {
  status: PostFriendshipStatus;
  /**
   * Outgoing request id (from the send or status response) used by
   * "Cancel Request", or the incoming request id used to accept an
   * incoming request. Null when the backend payload carried none.
   */
  requestId: string | null;
};

type ThemeColors = ReturnType<typeof useTheme>;

/** Local Mutual-send counters for one user, with once-only warnings. */
type MutualUsageState = MutualSendUsage & {
  weeklyWarned: boolean;
};

const MENU_WIDTH = 190;
const MENU_HEIGHT = 52;
const MENU_MARGIN = 12;
const MENU_GAP = 6;

function getContrastTextColor(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#FFFFFF";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.55 ? "#17232C" : "#FFFFFF";
}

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

export function FilledHeartIcon({
  size = 24,
  color = "#BFD535",
}: {
  size?: number;
  color?: string;
}) {
  // Pure-View heart (rotated square + two lobes): solid `color` fill on
  // every platform, no font glyph or SF/Material symbol-name dependency,
  // and the geometry fits inside the `size` box so nothing is clipped.
  const lobe = size * 0.52;
  const square = size * 0.52;
  // Subtle spring pop when the filled (loved) state mounts, so loving a
  // post feels physical without oversizing or flashing the icon.
  const [popScale] = useState(() => new Animated.Value(0.6));
  useEffect(() => {
    const animation = Animated.spring(popScale, {
      toValue: 1,
      speed: 18,
      bounciness: 14,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [popScale]);
  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        transform: [{ scale: popScale }],
      }}
    >
      <View
        style={{
          width: square,
          height: square,
          backgroundColor: color,
          transform: [{ rotate: "-45deg" }],
          marginTop: size * 0.14,
          borderRadius: size * 0.06,
        }}
      />
      <View
        style={{
          position: "absolute",
          width: lobe,
          height: lobe,
          borderRadius: lobe / 2,
          backgroundColor: color,
          top: size * 0.14,
          left: size * 0.12,
        }}
      />
      <View
        style={{
          position: "absolute",
          width: lobe,
          height: lobe,
          borderRadius: lobe / 2,
          backgroundColor: color,
          top: size * 0.14,
          right: size * 0.12,
        }}
      />
    </Animated.View>
  );
}

type PostFriendshipButtonProps = {
  authorId: string;
  authorName: string | null | undefined;
  status: PostFriendshipStatus | undefined;
  acting: boolean;
  theme: ThemeColors;
  onPress: (authorId: string) => void;
};

/**
 * Far-right Mutual / Cancel Request / Unmutual pill for a post header.
 * Memoized with primitive props so a friendship state change for one
 * author does not re-render other authors' buttons. While an action is
 * in flight the optimistic label stays visible (disabled, dimmed) —
 * no spinner swap — so the tap feels instant. While the friendship
 * status is still loading the reserved button area stays empty.
 */
const PostFriendshipButton = memo(function PostFriendshipButton({
  authorId,
  authorName,
  status,
  acting,
  theme,
  onPress,
}: PostFriendshipButtonProps) {
  if (status === undefined) {
    // Status still loading in the background: reserve the exact button
    // area (same dimensions, so the header never shifts) but render it
    // completely empty — no spinner, skeleton, pill, or placeholder
    // button until the real status arrives.
    return (
      <View
        style={[
          styles.friendshipButton,
          {
            backgroundColor: "transparent",
            borderColor: "transparent",
          },
        ]}
      />
    );
  }

  if (status === "mutual") {
    // Unmutual moved to the post options menu; render nothing here so the
    // Mutual / Cancel Request buttons below are unaffected and no button
    // area is reserved for a removed control.
    return null;
  }

  if (status === "pending_outgoing") {
    return (
      <Pressable
        accessibilityLabel={`Cancel mutual request to ${authorName ?? "author"}`}
        accessibilityRole="button"
        hitSlop={6}
        accessibilityState={{ disabled: acting }}
        disabled={acting}
        onPress={() => onPress(authorId)}
        style={[
          styles.friendshipButton,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
            opacity: acting ? 0.7 : 1,
          },
        ]}
      >
        <Text
          style={[
            styles.friendshipButtonText,
            styles.friendshipButtonCancelText,
            { color: theme.text },
          ]}
        >
          Cancel Request
        </Text>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityLabel={`Mutual ${authorName ?? "author"}`}
      accessibilityRole="button"
      hitSlop={6}
      accessibilityState={{ disabled: acting }}
      disabled={acting}
      onPress={() => onPress(authorId)}
      style={[
        styles.friendshipButton,
        {
          backgroundColor: Brand.colors.primary,
          borderColor: Brand.colors.primary,
          opacity: acting ? 0.7 : 1,
        },
      ]}
    >
      <Text
        style={[
          styles.friendshipButtonText,
          { color: Brand.colors.primaryForeground },
        ]}
      >
        Mutual
      </Text>
    </Pressable>
  );
});

type StatusPanelProps = {
  currentUserId: string;
  chats: Chat[];
  /** Bump after a new post is created (PostsButton composer) to refresh the feed. */
  refreshKey?: number;
  /** Connectivity signal from the home shell (socket/API failures). */
  isOffline?: boolean;
  /**
   * Search-results mode: show posts authored by these users only, fetched
   * via the existing per-author statuses API. The personalized feed cache
   * is neither read nor written in this mode.
   */
  authorFilterUserIds?: string[];
  /** Hide the built-in feed header (used by the search-results page, which provides its own header). */
  hideFeedHeader?: boolean;
  /**
   * External header rendered as the feed list's first item so it scrolls
   * together with the posts (Profile page: avatar + Edit Profile/Dashboard
   * actions collapse under the fixed page header). Takes precedence over
   * the built-in feed header; also shown above the loading/error states.
   */
  listHeaderComponent?: ReactElement;
  /**
   * Bottom-navbar scroll source for the feed list (default "status";
   *  the Profile page passes "profile" for its embedded feed).
   */
  navBarSourceId?: string;
  /**
   * Home feed only: render the Instagram-style Day story strip above the
   * feed header, backed by the active-Day summary endpoint (with the
   * loaded feed items as fallback). Off by default so the profile and
   * search-results usages are unchanged.
   */
  showDayStrip?: boolean;
  /**
   * Post-author tap (avatar/name/username). When provided (home shell),
   * the parent opens that author's profile in place. When absent (e.g.
   * the pushed search-results page), the default navigates to the home
   * shell with viewUser* params so the profile opens there.
   */
  onOpenAuthorProfile?: (author: StatusAuthor) => void;
  /**
   * Exact-post focus (e.g. a notification preview tap): fetch this post
   * by id, pin it to the top of the feed and scroll to it. Keyed by
   * nonce so repeat taps re-apply. Feed mode only.
   */
  focusStatus?: { id: string; nonce: string; commentId?: string } | null;
  /**
   * Home shell only: whether the Status pane is the focused/visible tab.
   * When false (tab switched away or another user's profile shown over it),
   * all Status videos are paused. Defaults to true for standalone usages
   * (pushed search-results page, embedded Profile feed) where the panel
   * is the screen's own content.
   */
  isPaneActive?: boolean;
};

type StatusPostCardProps = {
  item: StatusItem;
  theme: ThemeColors;
  isMine: boolean;
  postFriendshipStatus: PostFriendshipStatus | undefined;
  postFriendshipActing: boolean;
  localVideoUri?: string;
  localImageUri?: string;
  remoteVideoUrl?: string;
  remoteImageUrl?: string;
  mediaUnavailableOffline: boolean;
  isActiveVideo: boolean;
  shouldMountVideo: boolean;
  cachedVideoAspectRatio?: number;
  videoMuted: boolean;
  onAuthorPress: (author: StatusAuthor | undefined) => void;
  onHidePost: (post: StatusItem) => void;
  onPostFriendshipPress: (authorId: string) => void;
  onOpenMenu: (item: StatusItem) => void;
  registerMenuButton: (id: string, node: MenuAnchorNode | null) => void;
  onToggleLike: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onToggleMute: () => void;
  onVideoAspectRatio?: (postId: string, ratio: number) => void;
};

/**
 * One feed post. Memoized with primitive/derived props so parent
 * re-renders (scroll-driven active-video changes, notifications
 * badge, refresh state) only re-render the affected card.
 */
export const StatusPostCard = memo(function StatusPostCard({
  item,
  theme,
  isMine,
  postFriendshipStatus,
  postFriendshipActing,
  localVideoUri,
  localImageUri,
  remoteVideoUrl,
  remoteImageUrl,
  mediaUnavailableOffline,
  isActiveVideo,
  shouldMountVideo,
  cachedVideoAspectRatio,
  videoMuted,
  onAuthorPress,
  onHidePost,
  onPostFriendshipPress,
  onOpenMenu,
  registerMenuButton,
  onToggleLike,
  onShare,
  onOpenComments,
  onToggleMute,
  onVideoAspectRatio,
}: StatusPostCardProps) {
  const handleAspectRatioResolved = useCallback(
    (ratio: number) => {
      onVideoAspectRatio?.(item.id, ratio);
    },
    [item.id, onVideoAspectRatio],
  );
  const reacted = Boolean(item.reactedByMe);
  const reactionCount = item.reactionCount ?? 0;
  const commentCount = item.commentCount ?? 0;
  const textBg = item.backgroundColor || "#17232C";
  const textFg = getContrastTextColor(textBg);

  const fontSize =
    (item.textContent?.length ?? 0) <= 90
      ? 28
      : (item.textContent?.length ?? 0) <= 300
        ? 22
        : 17;

  const unavailableMediaPlaceholder = (
    <View style={styles.mediaBox}>
      <View style={styles.videoPlaceholder}>
        <SymbolView
          name={{
            ios: "exclamationmark.triangle",
            android: "warning",
            web: "warning",
          }}
          size={28}
          tintColor="#FFFFFF"
        />
      </View>
    </View>
  );
  const imageExpiresAt = Date.parse(item.expiresAt);
  const authorId = item.userId;
  const imageKey =
    item.type === "image" && item.imageUrl ? statusImageKey(item.id) : null;

  return (
    <View style={styles.postItem}>
      {/* Profile Header: author info left, friendship button far right. */}
      <View style={styles.postHeader}>
        <Pressable
          accessibilityLabel={`View ${item.author?.name ?? "author"}'s profile`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => onAuthorPress(item.author)}
        >
          <AvatarBadge
            uri={item.author?.avatarUrl}
            name={item.author?.name}
            size={42}
          />
        </Pressable>

        <View style={styles.authorMeta}>
          <Pressable
            accessibilityLabel={`View ${item.author?.name ?? "author"}'s profile`}
            accessibilityRole="button"
            hitSlop={4}
            onPress={() => onAuthorPress(item.author)}
          >
            <View style={styles.authorNameRow}>
              <Text
                numberOfLines={1}
                style={[styles.authorName, { color: theme.text }]}
              >
                {item.author?.name}
              </Text>
              {item.author?.isVerified ? <VerifiedSeal size={15} /> : null}
            </View>
          </Pressable>

          <Pressable
            accessibilityLabel={`View ${item.author?.name ?? "author"}'s profile`}
            accessibilityRole="button"
            hitSlop={4}
            onPress={() => onAuthorPress(item.author)}
          >
            <Text
              numberOfLines={1}
              style={[styles.authorSub, { color: theme.textSecondary }]}
            >
              @{item.author?.username} · {formatRelativeTime(item.createdAt)}
            </Text>
          </Pressable>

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
        </View>

        {!isMine && (
          <PostFriendshipButton
            authorId={authorId}
            authorName={item.author?.name}
            status={postFriendshipStatus}
            acting={postFriendshipActing}
            theme={theme}
            onPress={onPostFriendshipPress}
          />
        )}

        <Pressable
          ref={(node) => registerMenuButton(item.id, node)}
          accessibilityLabel="Post options"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => onOpenMenu(item)}
          style={styles.postMenuButton}
        >
          <EllipsisVertical size={22} color={theme.textSecondary} />
        </Pressable>
      </View>

      {/* Caption */}
      {item.type !== "text" && item.textContent ? (
        <ExpandableText
          text={item.textContent}
          textStyle={styles.captionText}
          theme={theme}
        />
      ) : null}

      {/* Full-width Media - No Card */}
      {item.type === "text" ? (
        <View style={[styles.textStage, { backgroundColor: textBg }]}>
          <Text
            style={[
              styles.postTextBody,
              {
                color: textFg,
                fontSize,
                lineHeight: Math.round(fontSize * 1.3),
              },
            ]}
          >
            {item.textContent}
          </Text>
        </View>
      ) : item.type === "video" && item.videoUrl ? (
        mediaUnavailableOffline ? (
          unavailableMediaPlaceholder
        ) : shouldMountVideo ? (
          <View style={styles.videoMediaBox}>
            <StatusVideoPlayer
              uri={localVideoUri ?? remoteVideoUrl ?? item.videoUrl}
              style={styles.videoFill}
              loop={false}
              muted={videoMuted}
              isActive={isActiveVideo}
              contentFit="cover"
              forwardBufferSeconds={FEED_VIDEO_BUFFER_SECONDS}
              dynamicAspectRatio
              initialAspectRatio={cachedVideoAspectRatio ?? null}
              onAspectRatioResolved={handleAspectRatioResolved}
            />
            <Pressable
              accessibilityLabel={videoMuted ? "Unmute video" : "Mute video"}
              accessibilityRole="button"
              onPress={() => onToggleMute()}
              style={styles.muteButton}
              hitSlop={8}
            >
              <SymbolView
                name={{
                  ios: videoMuted
                    ? "speaker.slash.fill"
                    : "speaker.wave.2.fill",
                  android: videoMuted ? "volume_off" : "volume_up",
                  web: videoMuted ? "volume_off" : "volume_up",
                }}
                size={18}
                tintColor="#FFFFFF"
              />
            </Pressable>
          </View>
        ) : (
          <View
            style={[
              styles.mediaBox,
              cachedVideoAspectRatio
                ? { aspectRatio: cachedVideoAspectRatio }
                : null,
            ]}
          >
            <View style={styles.videoPlaceholder}>
              <ActivityIndicator color="#FFFFFF" />
            </View>
          </View>
        )
      ) : item.imageUrl ? (
        mediaUnavailableOffline ? (
          unavailableMediaPlaceholder
        ) : remoteImageUrl && imageKey ? (
          <View style={styles.mediaBox}>
            <ManagedRemoteImage
              cacheKey={imageKey}
              url={remoteImageUrl}
              scope="status"
              expiresAt={
                Number.isFinite(imageExpiresAt) ? imageExpiresAt : null
              }
              preloadedLocalUri={localImageUri}
              style={styles.mediaFill}
              contentFit="cover"
              recyclingKey={item.id}
            />
          </View>
        ) : localImageUri ? (
          <View style={styles.mediaBox}>
            <Image
              source={{ uri: localImageUri }}
              style={styles.mediaFill}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
              recyclingKey={item.id}
            />
          </View>
        ) : (
          unavailableMediaPlaceholder
        )
      ) : (
        unavailableMediaPlaceholder
      )}

      {/* Music */}
      {item.music && (
        <View style={styles.musicRow}>
          <StatusMusicBadge
            track={item.music.track}
            startSeconds={item.music.startSeconds}
            endSeconds={item.music.endSeconds}
          />
        </View>
      )}

      {/* Actions: icon + text label (numeric counts kept when > 0). */}
      <View style={styles.actionBar}>
        {/* LEFT: LOVE */}
        <Pressable
          accessibilityLabel={reacted ? "Remove love" : "Love post"}
          accessibilityRole="button"
          onPress={() => void onToggleLike(item)}
          style={({ pressed }) => [
            styles.actionBtn,
            styles.actionBtnStart,
            { transform: [{ scale: pressed ? 0.88 : 1 }] },
          ]}
          hitSlop={8}
        >
          {reacted ? (
            <Heart size={25} color="#BFD535" fill="#BFD535" />
          ) : (
            <Heart size={25} color={theme.text} />
          )}
          <Text
            numberOfLines={1}
            style={[styles.actionLabel, { color: theme.text }]}
          >
            Love
          </Text>
          {reactionCount > 0 && (
            <Text
              numberOfLines={1}
              style={[styles.actionCount, { color: theme.textSecondary }]}
            >
              {reactionCount}
            </Text>
          )}
        </Pressable>

        {/* COMMENT */}
        <Pressable
          accessibilityLabel="View comments"
          accessibilityRole="button"
          onPress={() => onOpenComments(item)}
          hitSlop={8}
          style={styles.actionBtn}
        >
          <MessageSquareMore size={24} color={theme.text} />
          <Text
            numberOfLines={1}
            style={[styles.actionLabel, { color: theme.text }]}
          >
            Comment
          </Text>
          {commentCount > 0 && (
            <Text
              numberOfLines={1}
              style={[styles.actionCount, { color: theme.textSecondary }]}
            >
              {commentCount}
            </Text>
          )}
        </Pressable>

        {/* SHARE */}
        <Pressable
          accessibilityLabel="Share post"
          accessibilityRole="button"
          onPress={() => onShare(item)}
          hitSlop={8}
          style={[styles.actionBtn, styles.actionBtnEnd]}
        >
          <ExternalLink size={22} color={theme.text} />
          <Text
            numberOfLines={1}
            style={[styles.actionLabel, { color: theme.text }]}
          >
            Share
          </Text>
        </Pressable>
      </View>

      {/* Post Separator */}
      <View style={[styles.postSeparator, { backgroundColor: theme.border }]} />
    </View>
  );
});

const statusKeyExtractor = (item: StatusItem) => item.id;

function StatusPanelInner({
  currentUserId,
  chats,
  refreshKey,
  isOffline: isOfflineProp,
  authorFilterUserIds,
  hideFeedHeader,
  listHeaderComponent,
  showDayStrip,
  onOpenAuthorProfile,
  focusStatus,
  navBarSourceId = "status",
  isPaneActive = true,
}: StatusPanelProps) {
  const theme = useTheme();
  const router = useRouter();
  const navScrollHandler = useNavBarScrollHandler(navBarSourceId);
  const { unreadCount: unreadNotificationCount } = useNotifications();
  const { mutualUnreadCount } = useMutualUnread();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  // Search-results (author-filter) mode: posts come from the per-author
  // statuses API instead of the personalized feed, and the feed cache is
  // neither read nor written.
  const authorFilterKey = (authorFilterUserIds ?? [])
    .filter((id) => typeof id === "string" && id.length > 0)
    .join(",");
  const isAuthorFilterMode = authorFilterKey.length > 0;
  const feedListRef = useRef<FlatList<StatusItem>>(null);
  const authorFilterModeRef = useRef(isAuthorFilterMode);
  useEffect(() => {
    authorFilterModeRef.current = isAuthorFilterMode;
  }, [isAuthorFilterMode]);
  const authorPagesRef = useRef<
    Record<string, { page: number; totalPages: number }>
  >({});
  const [searchOpen, setSearchOpen] = useState(false);
  // Tier 1 (RAM) seed so a re-mounted feed renders instantly; the effect
  // below then applies tier 2 (disk) and revalidates from the personalized
  // feed API. The legacy chronological statuses cache is intentionally not
  // read here — it was not personalized.
  const [initialFeedPreview] = useState(() =>
    isAuthorFilterMode ? null : getMemoryCachedFeed(currentUserId),
  );
  const [items, setItems] = useState<StatusItem[]>(
    initialFeedPreview?.items ?? [],
  );
  const [nextCursor, setNextCursor] = useState<string | null>(
    initialFeedPreview?.nextCursor ?? null,
  );
  const [hasMore, setHasMore] = useState(initialFeedPreview?.hasMore ?? false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuTarget, setMenuTarget] = useState<StatusItem | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [commentsTarget, setCommentsTarget] = useState<{
    postId: string;
    postAuthorId?: string;
    focusCommentId?: string | null;
  } | null>(null);
  // Feed video playback: only the topmost visible video plays, muted by
  // default; the mute preference is shared across all videos. Only videos
  // in or adjacent to the viewable window mount a native player.
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [viewableRange, setViewableRange] = useState<{
    min: number;
    max: number;
  }>({ min: 0, max: 2 });
  const [videoAspectRatios, setVideoAspectRatios] = useState<
    Record<string, number>
  >({});
  const [videoMuted, setVideoMuted] = useState(true);
  const [isAppActive, setIsAppActive] = useState(
    AppState.currentState === "active",
  );
  const [ownOffline, setOwnOffline] = useState(false);
  const [localMedia, setLocalMedia] = useState<Record<string, string>>({});
  const [mediaChecked, setMediaChecked] = useState<Record<string, boolean>>({});
  // Post-header Mutual button: friendship status + request id cached by
  // author id so repeated posts by the same author share one status fetch.
  const [friendshipByUser, setFriendshipByUser] = useState<
    Record<string, PostFriendshipEntry>
  >({});
  const [friendshipActingIds, setFriendshipActingIds] = useState<
    ReadonlySet<string>
  >(new Set());
  const effectiveOffline = ownOffline || Boolean(isOfflineProp);

  const feedSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const activeVideoIdRef = useRef<string | null>(null);
  const activeVideoKeyRef = useRef<string | null>(null);
  const pendingLocalMediaRef = useRef<Record<string, string>>({});
  const checkedMediaKeysRef = useRef<Set<string>>(new Set());
  const pendingFriendshipsRef = useRef<Record<string, PostFriendshipEntry>>({});
  const friendshipFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const menuButtonRefs = useRef<Map<string, MenuAnchorNode>>(new Map());
  // Like-toggle bookkeeping (per post id, see handleToggleLike):
  const likeSeqRef = useRef<Map<string, number>>(new Map()); // latest tap sequence
  const likePendingRef = useRef<Map<string, number>>(new Map()); // unsettled taps
  const likeChainRef = useRef<Map<string, Promise<void>>>(new Map()); // serialized requests
  const likeOptimisticRef = useRef<
    Map<string, { reacted: boolean; count: number }>
  >(new Map()); // synchronous mirror of optimistic state
  const likeBaseRef = useRef<Map<string, { reacted: boolean; count: number }>>(
    new Map(),
  ); // pre-burst snapshot for rollback
  // Friendship-button bookkeeping (per author id, see handlePostFriendshipPress):
  const friendshipByUserRef = useRef<Map<string, PostFriendshipEntry>>(
    new Map(),
  ); // synchronous mirror of friendshipByUser for handlers/loads
  const friendshipRequestedRef = useRef<Set<string>>(new Set()); // authors already fetched/in-flight
  const friendshipActingRef = useRef<Set<string>>(new Set()); // sync duplicate-tap guard
  const friendshipSeqRef = useRef<Map<string, number>>(new Map()); // bumped by user actions; stale status loads must not overwrite newer optimistic state
  const mutualSendUsageRef = useRef<Map<string, MutualUsageState>>(new Map()); // per-user send counters for approaching-limit warnings
  const friendshipCacheReadyRef = useRef(false); // true once the persistent friendship cache has been read (guards the persist effect below)

  // --- Sponsored-event tracking -------------------------------------------
  const hiddenFeedIdsRef = useRef<Set<string>>(new Set()); // posts hidden this session; in-flight responses must not resurrect them
  // Sponsored events are tracked separately from organic feed delivery,
  // deduped per session.
  const adImpressionSeenRef = useRef<Set<string>>(new Set());
  const adClickSeenRef = useRef<Set<string>>(new Set());

  const recordAdImpressionOnce = useCallback((item: StatusItem) => {
    const campaignId = item.sponsoredCampaignId;
    if (!campaignId) return;
    const key = `${campaignId}:${item.id}`;
    if (adImpressionSeenRef.current.has(key)) return;
    adImpressionSeenRef.current.add(key);
    void recordAdImpression({ campaignId, postId: item.id }).catch(
      () => undefined,
    );
  }, []);

  const recordAdClickOnce = useCallback((item: StatusItem) => {
    const campaignId = item.sponsoredCampaignId;
    if (!campaignId) return;
    const key = `${campaignId}:${item.id}`;
    if (adClickSeenRef.current.has(key)) return;
    adClickSeenRef.current.add(key);
    void recordAdClick({ campaignId, postId: item.id }).catch(() => undefined);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (friendshipFlushTimerRef.current) {
        clearTimeout(friendshipFlushTimerRef.current);
        friendshipFlushTimerRef.current = null;
      }
    };
  }, []);

  // Pause videos while the app is backgrounded; resume if still visible.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) =>
      setIsAppActive(state === "active"),
    );
    return () => sub.remove();
  }, []);

  // Navigation focus/blur for the Status pane: tab screens stay mounted
  // (display:'none') so unmounting cannot be relied on. When the pane loses
  // focus, clear the active video so every StatusVideoPlayer pauses and no
  // background audio/decoding continues. When focus returns, do NOT
  // auto-resume; normal viewability autoplay rules apply.
  const paneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (paneTimerRef.current) {
      clearTimeout(paneTimerRef.current);
      paneTimerRef.current = null;
    }
    if (!isPaneActive) {
      // Defer one tick so the state update is not issued synchronously
      // inside the effect body (which React discourages). One tick is
      // effectively immediate for stopping playback.
      paneTimerRef.current = setTimeout(() => {
        paneTimerRef.current = null;
        setActiveVideoId(null);
        activeVideoIdRef.current = null;
      }, 0);
    }
    return () => {
      if (paneTimerRef.current) {
        clearTimeout(paneTimerRef.current);
        paneTimerRef.current = null;
      }
    };
  }, [isPaneActive]);

  const handleViewableItemsChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: {
        isViewable: boolean;
        item: StatusItem;
        index?: number | null;
      }[];
    }) => {
      let minIdx = Infinity;
      let maxIdx = -1;
      for (const entry of viewableItems) {
        if (entry.isViewable && typeof entry.index === "number") {
          if (entry.index < minIdx) minIdx = entry.index;
          if (entry.index > maxIdx) maxIdx = entry.index;
        }
      }
      if (maxIdx >= 0) {
        setViewableRange((prev) =>
          prev.min === minIdx && prev.max === maxIdx
            ? prev
            : { min: minIdx, max: maxIdx },
        );
      }

      const firstViewable = viewableItems.find((v) => v.isViewable);
      const topItem = firstViewable?.item as StatusItem | undefined;
      const nextActiveId = topItem?.type === "video" ? topItem.id : null;
      activeVideoIdRef.current = nextActiveId;
      setActiveVideoId((prev) => (prev === nextActiveId ? prev : nextActiveId));

      const nextVideoKey = nextActiveId ? statusVideoKey(nextActiveId) : null;
      if (activeVideoKeyRef.current !== nextVideoKey) {
        if (activeVideoKeyRef.current) {
          setCachedMediaInUse(activeVideoKeyRef.current, false);
        }
        if (nextVideoKey) {
          setCachedMediaInUse(nextVideoKey, true);
        }
        activeVideoKeyRef.current = nextVideoKey;
      }

      // Flush any background-downloaded media for videos that are no longer
      // active (their player source can now swap without restarting play).
      const pending = pendingLocalMediaRef.current;
      const flushedKeys = Object.keys(pending).filter(
        (key) => key !== nextVideoKey,
      );
      if (flushedKeys.length > 0) {
        const updates: Record<string, string> = {};
        for (const key of flushedKeys) {
          updates[key] = pending[key];
          delete pending[key];
        }
        setLocalMedia((prev) => ({ ...prev, ...updates }));
      }

      // Download the top viewed video into the shared cache in the
      // background (deduped by the cache manager) for later offline use.
      if (topItem?.type === "video" && topItem.videoUrl) {
        const remoteUrl =
          resolveStatusMediaUrl(topItem.videoUrl) ?? topItem.videoUrl;
        const expiresAt = Date.parse(topItem.expiresAt);
        const key = statusVideoKey(topItem.id);
        void cacheMediaFile({
          key,
          url: remoteUrl,
          kind: "video",
          scope: "status",
          expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
        }).then((uri) => {
          if (!uri) return;
          pendingLocalMediaRef.current[key] = uri;
          if (activeVideoIdRef.current !== topItem.id) {
            const ready = pendingLocalMediaRef.current[key];
            delete pendingLocalMediaRef.current[key];
            if (ready) {
              setLocalMedia((prev) =>
                prev[key] === ready ? prev : { ...prev, [key]: ready },
              );
            }
          }
        });
      }

      // Record sponsored (ad) impressions for posts actually on screen.
      for (const entry of viewableItems) {
        if (!entry.isViewable) continue;
        const viewedItem = entry.item as StatusItem | undefined;
        if (viewedItem?.feedSource === "sponsored") {
          recordAdImpressionOnce(viewedItem);
        }
      }
    },
    [recordAdImpressionOnce],
  );

  const dedupeStatuses = useCallback((list: StatusItem[]): StatusItem[] => {
    const seen = new Set<string>();
    return list.filter((s) => {
      if (!s?.id || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, []);

  // Drops posts hidden this session so a response that started before a
  // hide cannot resurrect the post when it lands.
  const withoutHiddenFeedPosts = useCallback(
    (list: StatusItem[]): StatusItem[] => {
      if (hiddenFeedIdsRef.current.size === 0) return list;
      return list.filter((s) => !hiddenFeedIdsRef.current.has(s.id));
    },
    [],
  );

  // --- Search-results (author-filter) fetching -----------------------------
  // Reuses the existing per-author statuses API (`getPublicStatuses` with
  // `userId`). Each author is fetched independently (deduped in flight);
  // a partial failure still shows the authors that loaded.
  const fetchAuthorPosts = useCallback(
    async (
      userIds: string[],
      pageForUser: (userId: string) => number,
    ): Promise<
      {
        userId: string;
        page: number;
        totalPages: number;
        items: StatusItem[];
      }[]
    > => {
      const settled = await Promise.allSettled(
        userIds.map((userId) => {
          const page = pageForUser(userId);
          return runDeduped(
            `statuses:author:${userId}:${page}:${FEED_PAGE_SIZE}`,
            () => getPublicStatuses({ userId, page, limit: FEED_PAGE_SIZE }),
          );
        }),
      );
      const results: {
        userId: string;
        page: number;
        totalPages: number;
        items: StatusItem[];
      }[] = [];
      let firstError: unknown = null;
      settled.forEach((result, index) => {
        if (result.status === "fulfilled") {
          results.push({
            userId: userIds[index],
            page: result.value.pagination.page,
            totalPages: result.value.pagination.totalPages,
            items: result.value.items,
          });
        } else if (!firstError) {
          firstError = result.reason;
        }
      });
      if (results.length === 0 && firstError) throw firstError;
      return results;
    },
    [],
  );

  const sortByCreatedDesc = useCallback((list: StatusItem[]): StatusItem[] => {
    return [...list].sort((a, b) => {
      const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return Number.isFinite(diff) ? diff : 0;
    });
  }, []);

  const fetchStatuses = useCallback(
    async (isRefresh = false) => {
      const seq = ++feedSeqRef.current;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        if (isAuthorFilterMode) {
          const userIds = authorFilterKey.split(",").filter(Boolean);
          const results = await fetchAuthorPosts(userIds, () => 1);
          if (seq !== feedSeqRef.current) return;
          authorPagesRef.current = Object.fromEntries(
            results.map((r) => [
              r.userId,
              { page: r.page, totalPages: r.totalPages },
            ]),
          );
          setOwnOffline(false);
          setItems(
            dedupeStatuses(
              withoutHiddenFeedPosts(
                sortByCreatedDesc(results.flatMap((r) => r.items)),
              ),
            ),
          );
          return;
        }
        const res = await runDeduped(
          `feed:${currentUserId}:first:${FEED_PAGE_SIZE}`,
          () => getPersonalizedFeed({ limit: FEED_PAGE_SIZE }),
        );
        if (seq !== feedSeqRef.current) return;
        setOwnOffline(false);
        setItems(dedupeStatuses(withoutHiddenFeedPosts(res.items)));
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
      } catch (err) {
        if (seq !== feedSeqRef.current) return;
        if (isAuthorFilterMode) {
          // Author-filtered results are not cached; keep any loaded posts
          // visible and surface the error/empty state as appropriate.
          if (isNetworkError(err)) setOwnOffline(true);
          setError("Couldn't load posts");
          return;
        }
        if (isNetworkError(err)) {
          setOwnOffline(true);
          const cached = await loadCachedFeed(currentUserId);
          if (cached && cached.items.length > 0) {
            if (seq !== feedSeqRef.current) return;
            setItems(withoutHiddenFeedPosts(cached.items));
            setNextCursor(cached.nextCursor);
            setHasMore(cached.hasMore);
            setError(null);
            return;
          }
        }
        setError("Couldn't load posts");
      } finally {
        if (seq === feedSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      authorFilterKey,
      currentUserId,
      dedupeStatuses,
      fetchAuthorPosts,
      isAuthorFilterMode,
      sortByCreatedDesc,
      withoutHiddenFeedPosts,
    ],
  );

  // Search-results initial load: per-author posts merged newest-first.
  // State is only updated from async callbacks (loading starts true).
  useEffect(() => {
    if (!isAuthorFilterMode) return;
    let active = true;
    const seq = ++feedSeqRef.current;
    const userIds = authorFilterKey.split(",").filter(Boolean);
    void fetchAuthorPosts(userIds, () => 1)
      .then((results) => {
        if (!active || seq !== feedSeqRef.current) return;
        authorPagesRef.current = Object.fromEntries(
          results.map((r) => [
            r.userId,
            { page: r.page, totalPages: r.totalPages },
          ]),
        );
        setOwnOffline(false);
        setItems(
          dedupeStatuses(
            withoutHiddenFeedPosts(
              sortByCreatedDesc(results.flatMap((r) => r.items)),
            ),
          ),
        );
      })
      .catch((err) => {
        if (!active || seq !== feedSeqRef.current) return;
        if (isNetworkError(err)) setOwnOffline(true);
        setError("Couldn't load posts");
      })
      .finally(() => {
        if (active && seq === feedSeqRef.current) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    authorFilterKey,
    dedupeStatuses,
    fetchAuthorPosts,
    isAuthorFilterMode,
    refreshKey,
    sortByCreatedDesc,
    withoutHiddenFeedPosts,
  ]);

  // Initial load, and refetch whenever a new post triggers refreshKey.
  // State is only updated from async callbacks here (loading starts true).
  useEffect(() => {
    if (isAuthorFilterMode) return;
    let active = true;
    let fetched = false;
    const seq = ++feedSeqRef.current;

    // Show previously fetched personalized posts immediately, then
    // replace them when the network fetch succeeds.
    void loadCachedFeed(currentUserId).then((cached) => {
      if (
        !active ||
        fetched ||
        seq !== feedSeqRef.current ||
        !cached ||
        cached.items.length === 0
      ) {
        return;
      }
      setItems(withoutHiddenFeedPosts(cached.items));
      setNextCursor(cached.nextCursor);
      setHasMore(cached.hasMore);
      setLoading(false);
    });

    void runDeduped(`feed:${currentUserId}:first:${FEED_PAGE_SIZE}`, () =>
      getPersonalizedFeed({ limit: FEED_PAGE_SIZE }),
    )
      .then((res) => {
        fetched = true;
        if (!active || seq !== feedSeqRef.current) return;
        setOwnOffline(false);
        setItems(dedupeStatuses(withoutHiddenFeedPosts(res.items)));
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
      })
      .catch(async (err) => {
        fetched = true;
        if (!active || seq !== feedSeqRef.current) return;
        if (isNetworkError(err)) {
          setOwnOffline(true);
          const cached = await loadCachedFeed(currentUserId);
          if (!active || seq !== feedSeqRef.current) return;
          if (cached && cached.items.length > 0) {
            setItems(withoutHiddenFeedPosts(cached.items));
            setNextCursor(cached.nextCursor);
            setHasMore(cached.hasMore);
            setError(null);
            return;
          }
        }
        setError("Couldn't load posts");
      })
      .finally(() => {
        if (active && seq === feedSeqRef.current) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    currentUserId,
    dedupeStatuses,
    isAuthorFilterMode,
    withoutHiddenFeedPosts,
    refreshKey,
  ]);

  // Exact-post focus (notification preview tap): fetch the post by id,
  // pin it above the feed items (deduped) and scroll to the top so the
  // exact post is what the user sees. Failures keep the current feed
  // (the offline banner already signals connectivity); no error UI.
  useEffect(() => {
    const focus = focusStatus;
    if (!focus?.id || isAuthorFilterMode) return;
    let active = true;
    void runDeduped(`status:focus:${focus.id}:${focus.nonce}`, () =>
      getStatusById(focus.id),
    )
      .then((post) => {
        if (!active || !post?.id) return;
        setOwnOffline(false);
        setItems((prev) =>
          dedupeStatuses([post, ...withoutHiddenFeedPosts(prev)]),
        );
        if (focus.commentId) {
          setCommentsTarget({
            postId: post.id,
            postAuthorId: post.userId,
            focusCommentId: focus.commentId,
          });
        }
        requestAnimationFrame(() => {
          feedListRef.current?.scrollToOffset({ offset: 0, animated: false });
        });
      })
      .catch((err) => {
        if (active && isNetworkError(err)) setOwnOffline(true);
      });
    return () => {
      active = false;
    };
  }, [focusStatus, isAuthorFilterMode, dedupeStatuses, withoutHiddenFeedPosts]);

  // Persist the personalized feed (order, cursor, hasMore) whenever it
  // changes — this also keeps hides, deletions and reaction updates in
  // sync for the next offline open. Author-filtered results are not
  // written to the feed cache.
  useEffect(() => {
    if (items.length === 0 || isAuthorFilterMode) return;
    const timer = setTimeout(() => {
      void saveCachedFeed(currentUserId, items, nextCursor, hasMore);
    }, 400);
    return () => clearTimeout(timer);
  }, [currentUserId, isAuthorFilterMode, items, nextCursor, hasMore]);

  // Resolve which feed media files are already stored locally in one batch
  // per newly added slice rather than re-running N separate state updates.
  useEffect(() => {
    if (items.length === 0) return;
    const uncheckedKeys: string[] = [];
    for (const item of items) {
      const key =
        item.type === "video" && item.videoUrl
          ? statusVideoKey(item.id)
          : item.type === "image" && item.imageUrl
            ? statusImageKey(item.id)
            : null;
      if (!key || checkedMediaKeysRef.current.has(key)) continue;
      checkedMediaKeysRef.current.add(key);
      uncheckedKeys.push(key);
    }
    if (uncheckedKeys.length === 0) return;
    void Promise.all(
      uncheckedKeys.map(async (key) => ({
        key,
        uri: await getCachedMediaUri(key),
      })),
    ).then((results) => {
      if (!isMountedRef.current) return;
      setMediaChecked((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const { key } of results) {
          if (!next[key]) {
            next[key] = true;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setLocalMedia((prev) => {
        let next: Record<string, string> | null = null;
        for (const { key, uri } of results) {
          if (uri && prev[key] !== uri) {
            if (!next) next = { ...prev };
            next[key] = uri;
          }
        }
        return next ?? prev;
      });
    });
  }, [items]);

  const applyPostFriendshipEntry = useCallback(
    (authorId: string, entry: PostFriendshipEntry) => {
      friendshipByUserRef.current.set(authorId, entry);
      setFriendshipByUser((prev) => {
        const existing = prev[authorId];
        return existing?.status === entry.status &&
          existing?.requestId === entry.requestId
          ? prev
          : { ...prev, [authorId]: entry };
      });
    },
    [],
  );

  const queueBackgroundFriendshipEntry = useCallback(
    (authorId: string, entry: PostFriendshipEntry) => {
      friendshipByUserRef.current.set(authorId, entry);
      pendingFriendshipsRef.current[authorId] = entry;
      if (friendshipFlushTimerRef.current) return;
      friendshipFlushTimerRef.current = setTimeout(() => {
        friendshipFlushTimerRef.current = null;
        if (!isMountedRef.current) return;
        const batch = pendingFriendshipsRef.current;
        pendingFriendshipsRef.current = {};
        const entries = Object.entries(batch);
        if (entries.length === 0) return;
        setFriendshipByUser((prev) => {
          let next: Record<string, PostFriendshipEntry> | null = null;
          for (const [id, value] of entries) {
            const existing = prev[id];
            if (
              existing?.status !== value.status ||
              existing?.requestId !== value.requestId
            ) {
              if (!next) next = { ...prev };
              next[id] = value;
            }
          }
          return next ?? prev;
        });
      }, 60);
    },
    [],
  );

  const bumpFriendshipSeq = useCallback((authorId: string) => {
    const next = (friendshipSeqRef.current.get(authorId) ?? 0) + 1;
    friendshipSeqRef.current.set(authorId, next);
    return next;
  }, []);

  // Cache-first friendship buttons: seed from RAM, then the persistent
  // per-user record, without marking authors as fetched — the existing
  // per-author status load below still revalidates every author in the
  // background and its sequence guard protects optimistic actions.
  useEffect(() => {
    let active = true;
    const seed = (record: CachedFriendshipStatuses | null) => {
      if (record) {
        for (const [authorId, entry] of Object.entries(record)) {
          if (!authorId || authorId === currentUserId) continue;
          if (friendshipByUserRef.current.has(authorId)) continue;
          if (!entry || typeof entry.status !== "string") continue;
          applyPostFriendshipEntry(authorId, {
            status: entry.status as PostFriendshipStatus,
            requestId:
              typeof entry.requestId === "string" ? entry.requestId : null,
          });
        }
      }
      friendshipCacheReadyRef.current = true;
    };
    const memoryRecord = getMemoryCachedFriendshipStatuses(currentUserId);
    if (memoryRecord) seed(memoryRecord);
    void loadCachedFriendshipStatuses(currentUserId).then((record) => {
      if (active) seed(record);
    });
    return () => {
      active = false;
    };
  }, [applyPostFriendshipEntry, currentUserId]);

  // Persist friendship entries (seeds, revalidations, optimistic actions)
  // once the cache has been read, so the next mount renders buttons
  // instantly. Errors from the background status load already fall back
  // to a "Mutual" button without touching this record.
  useEffect(() => {
    if (!friendshipCacheReadyRef.current) return;
    const timer = setTimeout(() => {
      void saveCachedFriendshipStatuses(currentUserId, friendshipByUser);
    }, 500);
    return () => clearTimeout(timer);
  }, [currentUserId, friendshipByUser]);

  const getMutualUsageState = useCallback(
    (userKey: string): MutualUsageState => {
      const existing = mutualSendUsageRef.current.get(userKey);
      if (existing) return existing;
      const created: MutualUsageState = {
        weeklyUsed: 0,
        weeklyWarned: false,
      };
      mutualSendUsageRef.current.set(userKey, created);
      return created;
    },
    [],
  );

  // Seed local counters from server remaining counts when a response
  // carried them (authoritative over the local increment). Silent:
  // warnings fire only after a successful send, never on feed load.
  const seedMutualUsage = useCallback(
    (summary: MutualRateLimitSummary | undefined) => {
      if (!currentUserId || !summary) return;
      const seeded = usageFromRateLimitSummary(summary);
      if (seeded.weeklyUsed === undefined) return;
      const prev = getMutualUsageState(currentUserId);
      mutualSendUsageRef.current.set(currentUserId, {
        ...prev,
        weeklyUsed: seeded.weeklyUsed ?? prev.weeklyUsed,
      });
    },
    [currentUserId, getMutualUsageState],
  );

  // Count one successful Mutual send for the current user and warn once
  // when a threshold is first crossed (25/30 weekly).
  const recordMutualSendSuccess = useCallback(
    (summary: MutualRateLimitSummary | undefined) => {
      if (!currentUserId) return;
      const prev = getMutualUsageState(currentUserId);
      const seeded = usageFromRateLimitSummary(summary);
      const weeklyUsed = seeded.weeklyUsed ?? prev.weeklyUsed + 1;
      const approaching = getApproachingMutualLimitWarnings({
        weeklyUsed,
      });
      const newWeeklyWarning = approaching.weekly && !prev.weeklyWarned;
      mutualSendUsageRef.current.set(currentUserId, {
        weeklyUsed,
        weeklyWarned: prev.weeklyWarned || approaching.weekly,
      });
      if (newWeeklyWarning) {
        Alert.alert("Mutual", MUTUAL_WEEKLY_APPROACHING_MESSAGE);
      }
    },
    [currentUserId, getMutualUsageState],
  );

  // Load each author's friendship status once (cached by author id in
  // friendshipByUser, so repeat posts by the same author never refetch).
  // Fetches run in the background and never block scrolling or playback,
  // and a fetch never overwrites a newer optimistic/action state: the
  // per-author sequence is captured before fetching and checked on return.
  useEffect(() => {
    if (items.length === 0) return;
    for (const item of items) {
      const authorId = item.userId;
      if (!authorId || authorId === currentUserId) continue;
      if (friendshipRequestedRef.current.has(authorId)) continue;
      // Mark synchronously before fetching so re-renders, StrictMode
      // double-effects and pagination cannot duplicate the request.
      friendshipRequestedRef.current.add(authorId);
      const seqAtLoadStart = friendshipSeqRef.current.get(authorId) ?? 0;
      void getFriendshipStatus(authorId)
        .then((result) => {
          if (
            (friendshipSeqRef.current.get(authorId) ?? 0) !== seqAtLoadStart
          ) {
            return;
          }
          queueBackgroundFriendshipEntry(authorId, {
            status: result.status,
            requestId: result.requestId,
          });
          seedMutualUsage(result.rateLimit);
        })
        .catch(() => {
          if (
            (friendshipSeqRef.current.get(authorId) ?? 0) !== seqAtLoadStart
          ) {
            return;
          }
          // No per-author alert (it would spam the feed): fall back to
          // "Mutual" and allow the load to retry on the next feed change.
          friendshipRequestedRef.current.delete(authorId);
          queueBackgroundFriendshipEntry(authorId, {
            status: "error",
            requestId: null,
          });
        });
    }
  }, [currentUserId, items, queueBackgroundFriendshipEntry, seedMutualUsage]);

  // Shared error reporter for the Mutual / Cancel Request / Unmutual flows.
  const notifyError = useCallback(
    (
      title: string,
      err: unknown,
      fallback: string,
      rateLimitAware = false,
    ) => {
      let message = fallback;
      const status = err instanceof ApiError ? err.status : undefined;
      if (status === 429 && rateLimitAware) {
        message = getFriendshipRateLimitMessage(err) ?? fallback;
      } else if (status === 429) {
        message = fallback;
      } else if (
        err instanceof Error &&
        err.message &&
        !/Request failed \(\d+\)/.test(err.message)
      ) {
        message = err.message;
      }
      Alert.alert(title, message);
    },
    [currentUserId],
  );

  const handlePostFriendshipPress = useCallback(
    (authorId: string) => {
      if (!authorId || authorId === currentUserId) return;
      if (friendshipActingRef.current.has(authorId)) return;
      const currentEntry = friendshipByUserRef.current.get(authorId);
      // Status not loaded yet (fetch in flight): no-op, never send blind.
      if (!currentEntry) return;
      const current = currentEntry.status;

      // Synchronous in-flight guard: set before any await so a second tap
      // in the same tick is ignored. The network call runs in the
      // background; the optimistic label below changes immediately.
      friendshipActingRef.current.add(authorId);
      setFriendshipActingIds((prev) => new Set(prev).add(authorId));
      const clearActing = () => {
        friendshipActingRef.current.delete(authorId);
        setFriendshipActingIds((prev) => {
          const next = new Set(prev);
          next.delete(authorId);
          return next;
        });
      };

      void (async () => {
        try {
          if (current === "mutual") {
            bumpFriendshipSeq(authorId);
            applyPostFriendshipEntry(authorId, {
              status: "none",
              requestId: null,
            });
            try {
              await unmutualUser(authorId);
              applyPostFriendshipEntry(authorId, {
                status: "none",
                requestId: null,
              });
            } catch (err) {
              applyPostFriendshipEntry(authorId, currentEntry);
              notifyError(
                "Unmutual",
                err,
                "Could not unmutual. Please try again.",
              );
            }
            return;
          }

          if (current === "pending_outgoing") {
            let requestId = currentEntry.requestId;
            if (!requestId) {
              // Fallback only: the send/status payload carried no request
              // id. Fetch the status once to obtain the exact id (or to
              // learn the request no longer exists) instead of cancelling
              // the wrong — or no — request.
              try {
                const fresh = await getFriendshipStatus(authorId);
                if (fresh.status !== "pending_outgoing") {
                  applyPostFriendshipEntry(authorId, {
                    status: fresh.status,
                    requestId: fresh.requestId,
                  });
                  return;
                }
                requestId = fresh.requestId;
              } catch (err) {
                notifyError(
                  "Cancel Request",
                  err,
                  "Could not cancel request. Please try again.",
                );
                return;
              }
              if (!requestId) {
                notifyError(
                  "Cancel Request",
                  null,
                  "Could not cancel request. Please try again.",
                );
                return;
              }
            }
            const cancelRequestId: string = requestId;
            bumpFriendshipSeq(authorId);
            applyPostFriendshipEntry(authorId, {
              status: "none",
              requestId: null,
            });
            try {
              await cancelMutualRequest(cancelRequestId);
              applyPostFriendshipEntry(authorId, {
                status: "none",
                requestId: null,
              });
            } catch (err) {
              applyPostFriendshipEntry(authorId, {
                status: "pending_outgoing",
                requestId: cancelRequestId,
              });
              notifyError(
                "Cancel Request",
                err,
                "Could not cancel request. Please try again.",
              );
            }
            return;
          }

          if (current === "pending_incoming") {
            // The author already asked the viewer: tapping Mutual accepts
            // that request instead of sending a duplicate outgoing one.
            let requestId = currentEntry.requestId;
            if (!requestId) {
              try {
                const fresh = await getFriendshipStatus(authorId);
                if (fresh.status !== "pending_incoming") {
                  applyPostFriendshipEntry(authorId, {
                    status: fresh.status,
                    requestId: fresh.requestId,
                  });
                  return;
                }
                requestId = fresh.requestId;
              } catch (err) {
                notifyError(
                  "Mutual",
                  err,
                  "Could not send mutual request. Please try again.",
                );
                return;
              }
              if (!requestId) {
                notifyError(
                  "Mutual",
                  null,
                  "Could not send mutual request. Please try again.",
                );
                return;
              }
            }
            const acceptRequestId: string = requestId;
            bumpFriendshipSeq(authorId);
            applyPostFriendshipEntry(authorId, {
              status: "mutual",
              requestId: null,
            });
            try {
              await acceptMutualRequest(acceptRequestId);
              applyPostFriendshipEntry(authorId, {
                status: "mutual",
                requestId: null,
              });
            } catch (err) {
              applyPostFriendshipEntry(authorId, currentEntry);
              notifyError(
                "Mutual",
                err,
                "Could not send mutual request. Please try again.",
              );
            }
            return;
          }

          // "none" / "error": flip to Cancel Request immediately (the
          // request id is stored from the send response when it lands),
          // then reconcile with the backend result. No status refetch.
          bumpFriendshipSeq(authorId);
          applyPostFriendshipEntry(authorId, {
            status: "pending_outgoing",
            requestId: null,
          });
          try {
            const result = await sendMutualRequest(authorId);
            applyPostFriendshipEntry(authorId, {
              status: result.status,
              requestId: result.requestId,
            });
            recordMutualSendSuccess(result.rateLimit);
          } catch (err) {
            applyPostFriendshipEntry(authorId, currentEntry);
            notifyError(
              "Mutual",
              err,
              "Could not send mutual request. Please try again.",
              true,
            );
          }
        } finally {
          clearActing();
        }
      })();
    },
    [
      applyPostFriendshipEntry,
      bumpFriendshipSeq,
      currentUserId,
      notifyError,
      recordMutualSendSuccess,
    ],
  );

  // Opens the dedicated search-results page for the selected user(s).
  const handleOpenUserPosts = (users: PublicUser[]) => {
    const valid = users.filter((u) => u?.id);
    if (valid.length === 0) return;
    setSearchOpen(false);
    const label =
      valid.length === 1
        ? `Posts by ${valid[0].name} (@${valid[0].username})`
        : `Posts from ${valid.length} users`;
    router.push({
      pathname: "/status-search",
      params: { userIds: valid.map((u) => u.id).join(","), label },
    } as never);
  };

  // Post author tap: open the author's profile. Embedded in the home
  // shell the parent handles it in place; on pushed screens navigate to
  // the home shell with viewUser* params (consumed by the shell).
  const handleAuthorPress = useCallback(
    (author: StatusAuthor | undefined) => {
      if (!author?.id) return;
      if (onOpenAuthorProfile) {
        onOpenAuthorProfile(author);
        return;
      }
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: author.id,
          viewUsername: author.username ?? "",
          viewName: author.name ?? "",
          viewAvatarUrl: author.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [onOpenAuthorProfile, router],
  );

  // Hides a post from this feed: optimistic removal (persisted via the
  // feed persist effect above), then POST /feed/:postId/hide, rolling
  // back to the original index if the request fails. Used by the inline
  // "Hide" affordance on recommended posts and by Hide Post in the
  // post options menu (any post).
  const handleHideFeedPost = (post: StatusItem) => {
    const index = items.findIndex((s) => s.id === post.id);
    if (index < 0) return;
    const removed = items[index];
    hiddenFeedIdsRef.current.add(post.id);
    setItems((prev) => prev.filter((s) => s.id !== post.id));
    void hideFeedPost(post.id).catch((err) => {
      hiddenFeedIdsRef.current.delete(post.id);
      setItems((prev) =>
        prev.some((s) => s.id === removed.id)
          ? prev
          : [...prev.slice(0, index), removed, ...prev.slice(index)],
      );
      Alert.alert(
        "Feed",
        err instanceof Error
          ? err.message
          : "Couldn't hide this post. Please try again.",
      );
    });
  };

  const handleLoadMore = useCallback(async () => {
    if (loadingMore) return;
    if (isAuthorFilterMode) {
      // Next per-author page(s), appended below existing items so the
      // list never reorders under the reader while scrolling.
      const userIds = authorFilterKey.split(",").filter(Boolean);
      const moreUserIds = userIds.filter((userId) => {
        const state = authorPagesRef.current[userId];
        return !state || state.page < state.totalPages;
      });
      if (moreUserIds.length === 0) return;
      const seq = feedSeqRef.current;
      setLoadingMore(true);
      try {
        const results = await fetchAuthorPosts(
          moreUserIds,
          (userId) => (authorPagesRef.current[userId]?.page ?? 0) + 1,
        );
        if (seq !== feedSeqRef.current) return;
        for (const result of results) {
          authorPagesRef.current[result.userId] = {
            page: result.page,
            totalPages: result.totalPages,
          };
        }
        const batch = dedupeStatuses(
          withoutHiddenFeedPosts(
            sortByCreatedDesc(results.flatMap((r) => r.items)),
          ),
        );
        setItems((prev) => {
          const seen = new Set(prev.map((s) => s.id));
          return [...prev, ...batch.filter((s) => !seen.has(s.id))];
        });
        setOwnOffline(false);
      } catch (err) {
        if (isNetworkError(err)) setOwnOffline(true);
      } finally {
        setLoadingMore(false);
      }
      return;
    }
    if (!hasMore || !nextCursor) return;
    const seq = feedSeqRef.current;
    const cursor = nextCursor;
    setLoadingMore(true);
    try {
      const res = await runDeduped(
        `feed:${currentUserId}:${cursor}:${FEED_PAGE_SIZE}`,
        () => getPersonalizedFeed({ cursor, limit: FEED_PAGE_SIZE }),
      );
      if (seq !== feedSeqRef.current) return;
      const nextItems = dedupeStatuses(withoutHiddenFeedPosts(res.items));
      setItems((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return [...prev, ...nextItems.filter((s) => !seen.has(s.id))];
      });
      setNextCursor(res.nextCursor);
      setHasMore(res.hasMore);
      setOwnOffline(false);
    } catch (err) {
      // Keep existing items; pull-to-refresh can retry.
      if (isNetworkError(err)) setOwnOffline(true);
    } finally {
      setLoadingMore(false);
    }
  }, [
    authorFilterKey,
    currentUserId,
    dedupeStatuses,
    fetchAuthorPosts,
    hasMore,
    isAuthorFilterMode,
    loadingMore,
    nextCursor,
    sortByCreatedDesc,
    withoutHiddenFeedPosts,
  ]);

  // Live love/reaction updates from other users.
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const handler = (payload: {
      statusId: string;
      reactionCount: number;
      reactedByMe: boolean;
    }) => {
      if (!payload?.statusId) return;
      // Don't let a broadcast overwrite the user's pending optimistic taps;
      // the latest tap's API response reconciles the authoritative count.
      if ((likePendingRef.current.get(payload.statusId) ?? 0) > 0) return;
      likeOptimisticRef.current.set(payload.statusId, {
        reacted: payload.reactedByMe,
        count: payload.reactionCount,
      });
      setItems((prev) =>
        prev.map((s) =>
          s.id === payload.statusId
            ? {
                ...s,
                reactionCount: payload.reactionCount,
                reactedByMe: payload.reactedByMe,
              }
            : s,
        ),
      );
    };
    socket.on(SOCKET_EVENTS.STATUS_REACTION_UPDATED, handler);
    return () => {
      socket.off(SOCKET_EVENTS.STATUS_REACTION_UPDATED, handler);
    };
  }, []);

  const handleToggleLike = useCallback(
    (item: StatusItem) => {
      const id = item.id;
      // A Love tap on a sponsored post is its click signal (tracked
      // separately from organic engagement, once per session).
      if (item.feedSource === "sponsored") recordAdClickOnce(item);
      // Read the latest optimistic state synchronously (never the stale
      // render-time `item`), so rapid taps each flip from the previous tap.
      const current = likeOptimisticRef.current.get(id) ?? {
        reacted: Boolean(item.reactedByMe),
        count: item.reactionCount ?? 0,
      };
      const desired = !current.reacted;
      const nextCount = Math.max(0, current.count + (desired ? 1 : -1));

      const pending = likePendingRef.current.get(id) ?? 0;
      if (pending === 0) {
        // First tap of a burst: remember the server-confirmed base state.
        likeBaseRef.current.set(id, current);
      }
      const seq = (likeSeqRef.current.get(id) ?? 0) + 1;
      likeSeqRef.current.set(id, seq);
      likePendingRef.current.set(id, pending + 1);
      likeOptimisticRef.current.set(id, { reacted: desired, count: nextCount });

      // Optimistic UI updates immediately on every tap — no tap is dropped.
      setItems((prev) =>
        prev.map((s) =>
          s.id === id
            ? { ...s, reactedByMe: desired, reactionCount: nextCount }
            : s,
        ),
      );

      // Serialize requests per post so they cannot race or duplicate; each
      // sends its absolute desired state. A response is applied only if it
      // still belongs to the latest tap — stale responses never overwrite
      // newer user actions. Rollback happens only when the latest tap's
      // request genuinely fails, restoring the pre-burst base state.
      const previous = likeChainRef.current.get(id) ?? Promise.resolve();
      let run: Promise<void>;
      run = previous.then(async () => {
        try {
          const res = await toggleStatusReaction(id, desired);
          if (likeSeqRef.current.get(id) === seq) {
            const authoritative = {
              reacted: res.reactedByMe,
              count: res.reactionCount,
            };
            likeOptimisticRef.current.set(id, authoritative);
            setItems((prev) =>
              prev.map((s) =>
                s.id === id
                  ? {
                      ...s,
                      reactedByMe: authoritative.reacted,
                      reactionCount: authoritative.count,
                    }
                  : s,
              ),
            );
          }
        } catch {
          if (likeSeqRef.current.get(id) === seq) {
            const base = likeBaseRef.current.get(id) ?? current;
            likeOptimisticRef.current.set(id, base);
            setItems((prev) =>
              prev.map((s) =>
                s.id === id
                  ? {
                      ...s,
                      reactedByMe: base.reacted,
                      reactionCount: base.count,
                    }
                  : s,
              ),
            );
          }
        } finally {
          const remaining = (likePendingRef.current.get(id) ?? 1) - 1;
          if (remaining <= 0) {
            likePendingRef.current.delete(id);
            likeBaseRef.current.delete(id);
          } else {
            likePendingRef.current.set(id, remaining);
          }
          if (likeChainRef.current.get(id) === run) {
            likeChainRef.current.delete(id);
          }
        }
      });
      likeChainRef.current.set(id, run);
    },
    [recordAdClickOnce],
  );

  const closeMenu = useCallback(() => {
    setMenuTarget(null);
    setMenuAnchor(null);
  }, []);

  const openMenu = useCallback((item: StatusItem) => {
    const node = menuButtonRefs.current.get(item.id);
    if (node) {
      node.measureInWindow((x, y, width, height) => {
        setMenuAnchor({ x, y, width, height });
        setMenuTarget(item);
      });
    } else {
      setMenuAnchor(null);
      setMenuTarget(item);
    }
  }, []);

// Same reason set as the chat report flow (chat/[id].tsx) and Reels.
const REPORT_REASONS = [
  "Spam",
  "Harassment",
  "Impersonation",
  "Inappropriate content",
  "Scam or fraud",
  "Other",
] as const;

  const confirmDelete = useCallback(
    (item: StatusItem) => {
      closeMenu();
      Alert.alert(
        "Delete post?",
        "This post will be removed for everyone.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  await deleteStatus(item.id);
                  setItems((prev) => prev.filter((s) => s.id !== item.id));
                } catch (err) {
                  Alert.alert(
                    "Could not delete",
                    err instanceof Error ? err.message : "Please try again.",
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [closeMenu],
  );

  // Unmutual moved from the visible post button into the options menu.
  // Reuses the same API (unmutualUser), optimistic update, and error
  // handling as the existing Mutual flow, behind a confirmation dialog.
  const handleUnmutual = useCallback(
    (authorId: string, authorName: string | null | undefined) => {
      if (!authorId || authorId === currentUserId) return;
      if (friendshipActingRef.current.has(authorId)) return;
      const currentEntry = friendshipByUserRef.current.get(authorId);
      if (!currentEntry || currentEntry.status !== "mutual") return;

      friendshipActingRef.current.add(authorId);
      setFriendshipActingIds((prev) => new Set(prev).add(authorId));
      const clearActing = () => {
        friendshipActingRef.current.delete(authorId);
        setFriendshipActingIds((prev) => {
          const next = new Set(prev);
          next.delete(authorId);
          return next;
        });
      };

      closeMenu();
      Alert.alert(
        "Unmutual",
        `Remove ${authorName ?? "this user"} from your Mutual connections?`,
        [
          { text: "Cancel", style: "cancel", onPress: clearActing },
          {
            text: "Unmutual",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  bumpFriendshipSeq(authorId);
                  applyPostFriendshipEntry(authorId, {
                    status: "none",
                    requestId: null,
                  });
                  try {
                    await unmutualUser(authorId);
                    applyPostFriendshipEntry(authorId, {
                      status: "none",
                      requestId: null,
                    });
                  } catch (err) {
                    applyPostFriendshipEntry(authorId, currentEntry);
                    notifyError(
                      "Unmutual",
                      err,
                      "Could not unmutual. Please try again.",
                    );
                  }
                } finally {
                  clearActing();
                }
              })();
            },
          },
        ]
      );
    },
    [
      applyPostFriendshipEntry,
      bumpFriendshipSeq,
      closeMenu,
      currentUserId,
      notifyError,
    ],
  );

  // No post-level report endpoint exists; reuse the existing user report
  // API (same reasons/feedback copy as the chat report flow and Reels).
  const handleReportPost = useCallback(
    (item: StatusItem) => {
      closeMenu();
      Alert.alert("Report", "Choose a reason", [
        ...REPORT_REASONS.map((reason) => ({
          text: reason,
          onPress: () => {
            void reportUser(item.userId, {
              reason,
              details: `Reported from Status post (status ${item.id})`,
            })
              .then(() => {
                Alert.alert(
                  "Report submitted",
                  "Thank you. Our team will review your report.",
                );
              })
              .catch((err) => {
                Alert.alert(
                  "Report failed",
                  err instanceof Error
                    ? err.message
                    : "Could not submit report.",
                );
              });
          },
        })),
        { text: "Cancel", style: "cancel" as const },
      ]);
    },
    [closeMenu],
  );

  // "Hide User" reuses the existing block API: the personalized feed
  // excludes blocked authors, and the author's loaded posts are removed
  // from the current feed immediately.
  const confirmHideUser = useCallback(
    (item: StatusItem) => {
      closeMenu();
      Alert.alert(
        "Hide user?",
        `Posts from @${item.author.username} will no longer appear in your feed.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Hide User",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  await blockUser(item.userId);
                  setItems((prev) => prev.filter((s) => s.userId !== item.userId));
                  Alert.alert(
                    "User hidden",
                    "You won't see this user's posts anymore.",
                  );
                } catch (err) {
                  Alert.alert(
                    "Could not hide user",
                    err instanceof Error ? err.message : "Please try again.",
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [closeMenu],
  );

  // Stable callbacks for the memoized post cards: the plain
  // (non-memoized) hide handler and the shell chat callback are
  // forwarded through refs so card props stay stable across renders.
  const handleHideFeedPostRef = useRef(handleHideFeedPost);
  useEffect(() => {
    handleHideFeedPostRef.current = handleHideFeedPost;
  });
  const handleHideFeedPostStable = useCallback(
    (post: StatusItem) => handleHideFeedPostRef.current(post),
    [],
  );
  const handleHidePostFromMenu = useCallback(
    (item: StatusItem) => {
      closeMenu();
      handleHideFeedPostRef.current(item);
    },
    [closeMenu],
  );
  const handleOpenComments = useCallback((item: StatusItem) => {
    setCommentsTarget({ postId: item.id, postAuthorId: item.userId });
  }, []);
  const handleCommentCountChange = useCallback(
    (postId: string, commentCount: number) => {
      setItems((prev) =>
        prev.map((s) => (s.id === postId ? { ...s, commentCount } : s)),
      );
    },
    [],
  );
  const toggleVideoMute = useCallback(() => {
    setVideoMuted((m) => !m);
  }, []);
  const handleVideoAspectRatio = useCallback((postId: string, ratio: number) => {
    setVideoAspectRatios((prev) =>
      prev[postId] === ratio ? prev : { ...prev, [postId]: ratio },
    );
  }, []);
  const registerMenuButton = useCallback(
    (id: string, node: MenuAnchorNode | null) => {
      if (node) menuButtonRefs.current.set(id, node);
      else menuButtonRefs.current.delete(id);
    },
    [],
  );

  const renderPostItem = useCallback(
    ({ item, index }: { item: StatusItem; index: number }) => {
      const authorId = item.userId;
      const isVideo = item.type === "video" && Boolean(item.videoUrl);
      const videoKey = isVideo ? statusVideoKey(item.id) : null;
      const imageKey =
        item.type === "image" && item.imageUrl ? statusImageKey(item.id) : null;
      const localVideoUri = videoKey ? localMedia[videoKey] : undefined;
      const localImageUri = imageKey ? localMedia[imageKey] : undefined;
      const mediaUnavailableOffline =
        effectiveOffline &&
        ((videoKey !== null &&
          Boolean(mediaChecked[videoKey]) &&
          !localVideoUri) ||
          (imageKey !== null &&
            Boolean(mediaChecked[imageKey]) &&
            !localImageUri));
      const shouldMountVideo =
        isVideo &&
        isPaneActive &&
        index >= viewableRange.min - 1 &&
        index <= viewableRange.max + 1;
      return (
        <StatusPostCard
          item={item}
          theme={theme}
          isMine={item.userId === currentUserId}
          postFriendshipStatus={friendshipByUser[authorId]?.status}
          postFriendshipActing={friendshipActingIds.has(authorId)}
          localVideoUri={localVideoUri}
          localImageUri={localImageUri}
          remoteVideoUrl={
            resolveStatusMediaUrl(item.videoUrl) ?? item.videoUrl ?? undefined
          }
          remoteImageUrl={
            resolveStatusMediaUrl(item.imageUrl) ?? item.imageUrl ?? undefined
          }
          mediaUnavailableOffline={mediaUnavailableOffline}
          isActiveVideo={isAppActive && activeVideoId === item.id}
          shouldMountVideo={shouldMountVideo}
          cachedVideoAspectRatio={
            isVideo ? videoAspectRatios[item.id] : undefined
          }
          videoMuted={videoMuted}
          onAuthorPress={handleAuthorPress}
          onHidePost={handleHideFeedPostStable}
          onPostFriendshipPress={handlePostFriendshipPress}
          onOpenMenu={openMenu}
          registerMenuButton={registerMenuButton}
          onToggleLike={handleToggleLike}
          onShare={setShareTarget}
          onOpenComments={handleOpenComments}
          onToggleMute={toggleVideoMute}
          onVideoAspectRatio={handleVideoAspectRatio}
        />
      );
    },
    [
      theme,
      currentUserId,
      friendshipByUser,
      friendshipActingIds,
      effectiveOffline,
      localMedia,
      mediaChecked,
      isPaneActive,
      isAppActive,
      activeVideoId,
      viewableRange,
      videoAspectRatios,
      videoMuted,
      handleAuthorPress,
      handleHideFeedPostStable,
      handlePostFriendshipPress,
      openMenu,
      registerMenuButton,
      handleToggleLike,
      handleOpenComments,
      toggleVideoMute,
      handleVideoAspectRatio,
    ],
  );

  const handleEndReached = useCallback(() => {
    void handleLoadMore();
  }, [handleLoadMore]);

  // --- Day story strip (Home feed only, see `showDayStrip`) -----------
  // Primary source: backend active-Day summary (GET /statuses/days/summary)
  // — one lightweight metadata-only request covering every author with an
  // unexpired text/image Day (including the viewer) plus server-side
  // per-day viewed flags. Fallback (older backend / before first summary
  // lands): groups derived from the already-loaded feed items. Viewed
  // state persists server-side (status_views) and is mirrored locally.
  const [dayComposerOpen, setDayComposerOpen] = useState(false);
  const [dayViewerAuthorId, setDayViewerAuthorId] = useState<string | null>(
    null,
  );
  const [viewedDayIds, setViewedDayIds] = useState<string[]>([]);
  const dayViewApiCalledRef = useRef<Set<string>>(new Set());
  const [daySummaryGroups, setDaySummaryGroups] = useState<DayGroup[] | null>(
    () =>
      showDayStrip && !isAuthorFilterMode
        ? getMemoryCachedJson<DayGroup[]>(`day_summary:${currentUserId}`)
        : null,
  );
  const [myDayProfile, setMyDayProfile] = useState<{
    name: string;
    avatarUrl: string | null;
  }>(() => {
    const cached = showDayStrip ? getMemoryCachedProfile(currentUserId) : null;
    return {
      name: cached?.name || "You",
      avatarUrl: cached?.avatarUrl ?? null,
    };
  });

  const refreshDaySummary = useCallback(async () => {
    if (!showDayStrip || !currentUserId) return;
    try {
      const summary = await runDeduped(`day-summary:${currentUserId}`, () =>
        getActiveDaySummary(),
      );
      const groups: DayGroup[] = summary.map((g) => ({
        author: g.author,
        days: g.days,
      }));
      setDaySummaryGroups(groups);
      setMemoryCachedJson(`day_summary:${currentUserId}`, groups);
      const serverViewed = summary.flatMap((g) =>
        g.days.filter((d) => d.viewedByMe).map((d) => d.id),
      );
      if (serverViewed.length > 0) {
        setViewedDayIds((prev) => {
          const merged = Array.from(new Set([...prev, ...serverViewed]));
          if (merged.length === prev.length) return prev;
          void saveViewedDayIds(currentUserId, merged);
          return merged;
        });
      }
    } catch {
      // Offline or older backend without the summary endpoint: keep the
      // cached summary (if any) or the feed-derived fallback groups.
    }
  }, [showDayStrip, currentUserId]);

  useEffect(() => {
    if (!showDayStrip || !currentUserId) return;
    let active = true;
    void loadViewedDayIds(currentUserId).then((ids) => {
      if (active) setViewedDayIds(ids);
    });
    void loadCachedProfile(currentUserId).then((profile) => {
      if (active && profile) {
        setMyDayProfile({
          name: profile.name || "You",
          avatarUrl: profile.avatarUrl ?? null,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [showDayStrip, currentUserId]);

  // Initial Day-summary fetch (deferred out of the effect body; refreshes
  // also happen on pull-to-refresh, after posting, and on viewer close).
  useEffect(() => {
    if (!showDayStrip || !currentUserId) return;
    const timer = setTimeout(() => {
      void refreshDaySummary();
    }, 0);
    return () => clearTimeout(timer);
  }, [showDayStrip, currentUserId, refreshDaySummary]);

  const feedDayGroups = useMemo(
    () =>
      showDayStrip && !isAuthorFilterMode
        ? buildDayGroups(items, currentUserId)
        : [],
    [showDayStrip, isAuthorFilterMode, items, currentUserId],
  );
  const dayGroups = useMemo(
    () =>
      showDayStrip && !isAuthorFilterMode
        ? (daySummaryGroups ?? feedDayGroups)
        : [],
    [showDayStrip, isAuthorFilterMode, daySummaryGroups, feedDayGroups],
  );

  const handleDayViewed = useCallback(
    (dayId: string) => {
      setViewedDayIds((prev) => {
        if (prev.includes(dayId)) return prev;
        const next = [...prev, dayId];
        void saveViewedDayIds(currentUserId, next);
        return next;
      });
      // Persist server-side too (once per Day per session); on failure the
      // local ring still updates and the next view retries the write.
      if (!dayViewApiCalledRef.current.has(dayId)) {
        dayViewApiCalledRef.current.add(dayId);
        void markStatusViewed(dayId).catch(() => {
          dayViewApiCalledRef.current.delete(dayId);
        });
      }
    },
    [currentUserId],
  );

  // Memoized FlatList chrome: rebuilding these elements inline caused the
  // header/footer/refresh control to re-render on every parent render
  // (scroll-driven active-video changes, notification badge polls, etc.).
  // Pull-to-refresh also revalidates the Day summary so rings/authors
  // reflect the latest server state.
  const feedRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshing}
        onRefresh={() => {
          void fetchStatuses(true);
          void refreshDaySummary();
        }}
        tintColor={Brand.colors.primary}
      />
    ),
    [refreshing, fetchStatuses, refreshDaySummary],
  );

  const feedHeader = useMemo(
    () =>
      hideFeedHeader ? undefined : (
        <View style={styles.feedHeader}>
          <Text style={[styles.feedTitle, { color: theme.text }]}>QMeet</Text>
          <View style={styles.feedHeaderSideRight}>
            {!isAuthorFilterMode ? (
              <Pressable
                accessibilityLabel="Search users"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setSearchOpen(true)}
              >
                <Search size={22} color={theme.text} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityLabel={
                mutualUnreadCount > 0
                  ? `Mutual, ${mutualUnreadCount > 99 ? "99+" : mutualUnreadCount} unread requests`
                  : "Mutual"
              }
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => router.push("/mutual")}
            >
              <View style={styles.notificationBadgeWrap}>
                <User size={22} color={theme.text} />
                {mutualUnreadCount > 0 ? (
                  <View
                    style={[
                      styles.notificationBadge,
                      {
                        backgroundColor: theme.error,
                        borderColor: theme.background,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.notificationBadgeText,
                        { color: "#FFFFFF" },
                      ]}
                    >
                      {mutualUnreadCount > 99 ? "99+" : mutualUnreadCount}
                    </Text>
                  </View>
                ) : null}
              </View>
            </Pressable>
            <Pressable
              accessibilityLabel={
                unreadNotificationCount > 0
                  ? `Notifications, ${unreadNotificationCount > 99 ? "99+" : unreadNotificationCount} unread`
                  : "Notifications"
              }
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => router.push("/notifications")}
            >
              <View style={styles.notificationBadgeWrap}>
                <Bell size={22} color={theme.text} />
                {unreadNotificationCount > 0 ? (
                  <View
                    style={[
                      styles.notificationBadge,
                      {
                        backgroundColor: Brand.colors.primary,
                        borderColor: theme.background,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.notificationBadgeText,
                        { color: Brand.colors.primaryForeground },
                      ]}
                    >
                      {unreadNotificationCount > 99
                        ? "99+"
                        : unreadNotificationCount}
                    </Text>
                  </View>
                ) : null}
              </View>
            </Pressable>
          </View>
        </View>
      ),
    [
      hideFeedHeader,
      isAuthorFilterMode,
      unreadNotificationCount,
      mutualUnreadCount,
      theme,
      router,
      setSearchOpen,
    ],
  );

  const feedEmpty = useMemo(
    () => (
      <View style={styles.centered}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>
          {isAuthorFilterMode ? "No posts found" : "No posts yet"}
        </Text>
        <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
          {isAuthorFilterMode
            ? authorFilterKey.includes(",")
              ? "None of these users have posted yet."
              : "This user hasn't posted anything yet."
            : "Posts from QMeet users will appear here. Tap Post below to create your first post."}
        </Text>
      </View>
    ),
    [isAuthorFilterMode, authorFilterKey, theme],
  );

  const feedFooter = useMemo(
    () =>
      loadingMore ? (
        <View style={styles.loadingFooter}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : undefined,
    [loadingMore],
  );

  // Anchor the options menu to the ellipsis button that opened it, clamped
  // inside the window so it never renders off-screen or clipped. The menu
  // has two items for the owner's own posts (Hide Post / Delete Post)
  // and three (or four with Unmutual) for everyone else's
  // (Hide Post / Unmutual / Report / Hide User).
  const menuIsOwn =
    menuTarget !== null && menuTarget.userId === currentUserId;
  const hasUnmutual =
    !menuIsOwn &&
    menuTarget !== null &&
    friendshipByUser[menuTarget.userId]?.status === "mutual";
  const menuVisibleHeight = (
    menuIsOwn ? 2 : 3 + (hasUnmutual ? 1 : 0)
  ) * MENU_HEIGHT;
  const effectiveAnchor = menuAnchor ?? {
    x: windowWidth,
    y: MENU_MARGIN + 56,
    width: 0,
    height: 0,
  };
  const menuLeft = Math.min(
    Math.max(
      effectiveAnchor.x + effectiveAnchor.width - MENU_WIDTH,
      MENU_MARGIN,
    ),
    Math.max(MENU_MARGIN, windowWidth - MENU_WIDTH - MENU_MARGIN),
  );
  const belowMenuTop = effectiveAnchor.y + effectiveAnchor.height + MENU_GAP;
  const rawMenuTop =
    belowMenuTop + menuVisibleHeight <= windowHeight - MENU_MARGIN
      ? belowMenuTop
      : effectiveAnchor.y - menuVisibleHeight - MENU_GAP;
  const menuTop = Math.min(
    Math.max(rawMenuTop, MENU_MARGIN),
    Math.max(MENU_MARGIN, windowHeight - menuVisibleHeight - MENU_MARGIN),
  );

  const handleOpenCreateDay = useCallback(() => setDayComposerOpen(true), []);
  const handleOpenDay = useCallback(
    (authorId: string) => setDayViewerAuthorId(authorId),
    [],
  );

  const dayStripElement = useMemo(
    () =>
      showDayStrip ? (
        <DayStoryStrip
          currentUserId={currentUserId}
          myName={myDayProfile.name}
          myAvatarUrl={myDayProfile.avatarUrl}
          groups={dayGroups}
          viewedIds={viewedDayIds}
          onCreateDay={handleOpenCreateDay}
          onOpenDay={handleOpenDay}
        />
      ) : null,
    [
      showDayStrip,
      currentUserId,
      myDayProfile.name,
      myDayProfile.avatarUrl,
      dayGroups,
      viewedDayIds,
      handleOpenCreateDay,
      handleOpenDay,
    ],
  );

  const listHeader = useMemo(
    () =>
      showDayStrip ? (
        <>
          {listHeaderComponent ?? feedHeader}
          {dayStripElement}
        </>
      ) : (
        (listHeaderComponent ?? feedHeader)
      ),
    [showDayStrip, listHeaderComponent, feedHeader, dayStripElement],
  );

  return (
    <View style={styles.container}>
      <OfflineBanner visible={effectiveOffline} />
      {loading && items.length === 0 ? (
        <>
          {dayStripElement}
          {listHeaderComponent}
          <View style={styles.centered}>
            <ActivityIndicator color={Brand.colors.primary} />
          </View>
        </>
      ) : error && items.length === 0 ? (
        <>
          {dayStripElement}
          {listHeaderComponent}
          <View style={styles.centered}>
            <Text style={[styles.emptyTitle, { color: theme.error }]}>
              {error}
            </Text>
            <Pressable
              onPress={() => void fetchStatuses()}
              style={[styles.retryBtn, { borderColor: theme.border }]}
            >
              <Text style={[styles.retryText, { color: theme.text }]}>
                Retry
              </Text>
            </Pressable>
          </View>
        </>
      ) : (
        <FlatList
          ref={feedListRef}
          data={items}
          keyExtractor={statusKeyExtractor}
          contentContainerStyle={
            listHeaderComponent
              ? styles.feedContentNoTopPadding
              : styles.feedContent
          }
          initialNumToRender={3}
          windowSize={5}
          maxToRenderPerBatch={2}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews={false}
          viewabilityConfig={FEED_VIEWABILITY_CONFIG}
          onViewableItemsChanged={handleViewableItemsChanged}
          onEndReached={handleEndReached}
          onEndReachedThreshold={1.5}
          onScroll={navScrollHandler}
          scrollEventThrottle={16}
          refreshControl={feedRefreshControl}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={feedEmpty}
          ListFooterComponent={feedFooter}
          renderItem={renderPostItem}
        />
      )}

      {/* Post options: Hide Post / Delete Post (owner only); Report / Hide User (others) */}
      <Modal
        visible={Boolean(menuTarget)}
        animationType="fade"
        transparent
        onRequestClose={closeMenu}
      >
        <View style={styles.menuBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeMenu}
            accessibilityRole="button"
            accessibilityLabel="Close menu"
          />
          <View
            style={[
              styles.menuCard,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                left: menuLeft,
                top: menuTop,
                width: MENU_WIDTH,
              },
            ]}
          >
            {menuTarget ? (
              <>
                <Pressable
                  onPress={() => handleHidePostFromMenu(menuTarget)}
                  style={styles.menuItem}
                >
                  <Text style={[styles.menuItemText, { color: theme.text }]}>
                    Hide Post
                  </Text>
                </Pressable>
                {menuIsOwn ? (
                  <Pressable
                    onPress={() => confirmDelete(menuTarget)}
                    style={styles.menuItem}
                  >
                    <Text
                      style={[styles.menuItemDanger, { color: theme.error }]}
                    >
                      Delete Post
                    </Text>
                  </Pressable>
                ) : (
                  <>
                    {friendshipByUser[menuTarget.userId]?.status === "mutual" && (
                      <Pressable
                        onPress={() =>
                          handleUnmutual(
                            menuTarget.userId,
                            menuTarget.author?.name,
                          )
                        }
                        style={styles.menuItem}
                      >
                        <Text
                          style={[styles.menuItemText, { color: theme.text }]}
                        >
                          Unmutual
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={() => handleReportPost(menuTarget)}
                      style={styles.menuItem}
                    >
                      <Text
                        style={[styles.menuItemText, { color: theme.text }]}
                      >
                        Report
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => confirmHideUser(menuTarget)}
                      style={styles.menuItem}
                    >
                      <Text
                        style={[styles.menuItemDanger, { color: theme.error }]}
                      >
                        Hide User
                      </Text>
                    </Pressable>
                  </>
                )}
              </>
            ) : null}
          </View>
        </View>
      </Modal>

      <ShareStatusModal
        visible={Boolean(shareTarget)}
        status={shareTarget}
        chats={chats}
        onClose={() => setShareTarget(null)}
      />

      <PostCommentsModal
        visible={Boolean(commentsTarget)}
        postId={commentsTarget?.postId ?? null}
        postAuthorId={commentsTarget?.postAuthorId ?? null}
        focusCommentId={commentsTarget?.focusCommentId ?? null}
        onClose={() => setCommentsTarget(null)}
        onCommentCountChange={handleCommentCountChange}
        onAuthorPress={handleAuthorPress}
      />

      <StatusUserSearchModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenPosts={handleOpenUserPosts}
      />

      {showDayStrip ? (
        <>
          <DayComposerModal
            visible={dayComposerOpen}
            onClose={() => setDayComposerOpen(false)}
            onPosted={() => {
              void fetchStatuses();
              void refreshDaySummary();
            }}
          />
          <DayStoryViewer
            visible={dayViewerAuthorId !== null}
            groups={dayGroups}
            initialAuthorId={dayViewerAuthorId}
            onClose={() => {
              setDayViewerAuthorId(null);
              void refreshDaySummary();
            }}
            onMarkViewed={handleDayViewed}
          />
        </>
      ) : null}
    </View>
  );
}

// Memoized: the home shell keeps this pane mounted (hidden) after first
// visit, so unrelated shell updates must not re-render the whole feed.
export const StatusPanel = memo(StatusPanelInner);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },

  centered: {
    alignItems: "center",
    flex: 1,
    gap: 8,
    justifyContent: "center",
    padding: 24,
  },

  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
  },

  emptySub: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
  },

  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },

  retryText: {
    fontSize: 13,
    fontWeight: "600",
  },

  // Feed
  feedContent: {
    paddingTop: 8,
    paddingBottom: 24,
  },

  // External list header (Profile info) carries its own top padding;
  // dropping the feed's 8px here keeps the spacing above it unchanged.
  feedContentNoTopPadding: {
    paddingTop: 0,
    paddingBottom: 24,
  },

  feedHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },

  feedHeaderSide: {
    alignItems: "flex-start",
    flex: 1,
    justifyContent: "center",
  },

  feedHeaderSideRight: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 18,
    justifyContent: "flex-end",
  },

  notificationBadgeWrap: {
    position: "relative",
  },

  notificationBadge: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    height: 18,
    justifyContent: "center",
    minWidth: 18,
    paddingHorizontal: 4,
    position: "absolute",
    right: -7,
    top: -6,
  },

  notificationBadgeText: {
    fontSize: 9,
    fontWeight: "700",
  },

  feedTitle: {
    fontSize: 22,
    fontWeight: "800",
  },

  // Individual post
  postItem: {
    gap: 0,
    width: "100%",
  },

  // Author profile
  postHeader: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },

  // Far-right Mutual (primary) / Cancel Request (neutral) / Unmutual
  // (dim) pill button. Background/border/text colors are applied inline
  // from the theme (or Brand for the primary Mutual style).
  friendshipButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
    justifyContent: "center",
    minHeight: 34,
    minWidth: 78,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },

  friendshipButtonText: {
    fontSize: 13,
    fontWeight: "700",
  },

  friendshipButtonDimText: {
    fontWeight: "600",
  },

  friendshipButtonCancelText: {
    fontWeight: "600",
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
    gap: 2,
    minWidth: 0,
  },

  authorNameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 5,
  },

  authorName: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "700",
  },

  authorSub: {
    fontSize: 12,
  },
  suggestedRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 2,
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

  // Full-width image and video
  mediaBox: {
    aspectRatio: 4 / 5,
    backgroundColor: "#000000",
    overflow: "hidden",
    width: "100%",
  },

  // Video: full feed width, height comes from the video's actual aspect
  // ratio (set by StatusVideoPlayer via dynamicAspectRatio).
  videoMediaBox: {
    backgroundColor: "#000000",
    overflow: "hidden",
    width: "100%",
  },

  videoFill: {
    width: "100%",
  },

  muteButton: {
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    borderRadius: 999,
    padding: 8,
    position: "absolute",
    right: 10,
    top: 10,
  },

  mediaFill: {
    flex: 1,
    height: "100%",
    width: "100%",
  },

  videoPlaceholder: {
    alignItems: "center",
    backgroundColor: "#273A48",
    flex: 1,
    justifyContent: "center",
  },

  // Text post
  textStage: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 220,
    paddingHorizontal: 24,
    paddingVertical: 30,
    width: "100%",
  },

  postTextBody: {
    fontWeight: "600",
    textAlign: "center",
  },

  // Caption
  captionText: {
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 14,
    paddingBottom: 14,
  },

  captionAuthor: {
    fontWeight: "700",
  },

  seeMoreText: {
    fontSize: 13,
    fontWeight: "600",
    marginTop: 2,
  },

  // Music
  musicRow: {
    paddingHorizontal: 14,
    paddingTop: 10,
  },

  // Love, Comment, Share — three equal cells spanning the
  // same content box as the post header (paddingHorizontal 14, like
  // postHeader), so Love's content starts at the avatar's left edge
  // and Share's content ends at the Mutual button's right edge.
  actionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 54,
  },

  actionBtn: {
    flex: 1,
    minWidth: 0,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },

  // Edge cells hug the header boundaries (Love left, Share right);
  // the inner cell stays centered, keeping the distribution balanced.
  actionBtnStart: {
    justifyContent: "flex-start",
  },

  actionBtnEnd: {
    justifyContent: "flex-end",
  },

  actionLabel: {
    fontSize: 13,
    fontWeight: "600",
    includeFontPadding: false,
  },

  actionCount: {
    fontSize: 13,
    fontWeight: "600",
    includeFontPadding: false,
  },

  // Post divider
  postSeparator: {
    height: StyleSheet.hairlineWidth,
    marginTop: 2,
  },

  loadingFooter: {
    padding: 16,
  },

  // Delete menu: backdrop fills the modal; the card itself is absolutely
  // positioned from the measured ellipsis button (see menuLeft/menuTop).
  menuBackdrop: {
    backgroundColor: "rgba(0,0,0,0.35)",
    flex: 1,
  },

  menuCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
    overflow: "hidden",
    position: "absolute",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    zIndex: 1000,
  },

  menuItem: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },

  menuItemText: {
    fontSize: 15,
    fontWeight: "600",
  },

  menuItemDanger: {
    fontSize: 15,
    fontWeight: "600",
  },
});
