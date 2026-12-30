
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ellipsis, RotateCcw, RotateCw, SendHorizontal } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { VideoPlayer } from 'expo-video';
import { useIsFocused, useRouter } from 'expo-router';
import { useTheme } from '@/hooks/use-theme';
import { withAlpha } from '@/constants/theme';
import { StatusVideoPlayer, VideoSeekBar } from '@/components/shared/video/StatusVideoPlayer';
import { shouldMountReelVideo } from '@/components/shared/video/video-transition-state';
import { EditPostModal } from '@/components/home/EditPostModal';
import { RepostModal } from '@/components/home/RepostModal';
import { StatusActions } from '@/components/home/StatusActions';
import { StatusActionSheet } from '@/components/home/StatusActionSheet';
import { ShareStatusModal } from '@/components/home/ShareStatusModal';
import { PostCommentsModal } from '@/components/home/PostCommentsModal';
import { useHomeConversations } from '@/hooks/use-home-conversations';
import { usePostFriendships } from '@/hooks/use-post-friendships';
import { hideFeedPost } from '@/services/api/feed.api';
import { getReels } from '@/services/api/reels.api';
import { getStatusById, resolveStatusMediaUrl } from '@/services/api/statuses.api';
import { useConnectivity } from '@/services/network/connectivity';
import { requestStatusMediaRefresh, subscribeStatusMediaRefreshed } from '@/services/media/status-media-urls';
import {
  emitStatusRepostState,
  subscribeStatusRepostState,
} from '@/services/api/status-repost-events';
import {
  emitStatusSaveState,
  subscribeStatusSaveState,
} from '@/services/api/status-save-events';
import {
  useGetMyProfileQuery,
  useQuoteRepostStatusMutation,
  useRepostStatusMutation,
  useSaveStatusMutation,
  useToggleStatusReactionMutation,
  useUndoRepostStatusMutation,
  useUnsaveStatusMutation,
} from '@/store/api/baseApi';
import { runDeduped } from '@/services/cache/offline-cache';
import type { StatusItem } from '@/types/chat';

const PAGE_SIZE = 10;
const REELS_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 60 };
const REELS_ACTIVE_BUFFER_SECONDS = 15;
const REELS_PRELOAD_BUFFER_SECONDS = 4;
const REELS_CONTROLS_HIDE_MS = 2000;
const REELS_SKIP_SECONDS = 5;

type ReelsViewToken = {
  index?: number | null;
  item?: StatusItem | null;
};

function formatPostTime(createdAt: string): string {
  const d = new Date(createdAt);
  if (!Number.isFinite(d.getTime())) return '';
  const diffMs = Date.now() - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.floor(diffH / 24);
  if (diffD < 7) return `${diffD}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function commitPlayerSeek(
  targetPlayer: VideoPlayer,
  targetSeconds: number,
  resumePlayback: boolean
) {
  const total = targetPlayer.duration;
  const clamped = Math.min(
    Math.max(targetSeconds, 0),
    Number.isFinite(total) && total > 0 ? total : targetSeconds
  );
  targetPlayer.currentTime = clamped;
  if (resumePlayback) {
    targetPlayer.play();
  }
}

type ReelItemProps = {
  item: StatusItem;
  height: number;
  isActive: boolean;
  shouldMountVideo: boolean;
  theme: ReturnType<typeof useTheme>;
  onToggleLike: (item: StatusItem) => void;
  onToggleSave?: (item: StatusItem) => void;
  onPressRepost?: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onOpenMenu: (item: StatusItem) => void;
  onSeekingChange: (seeking: boolean) => void;
};

const ReelItem = memo(function ReelItem({
  item,
  height,
  isActive,
  shouldMountVideo,
  theme,
  onToggleLike,
  onToggleSave,
  onPressRepost,
  onOpenComments,
  onShare,
  onOpenMenu,
  onSeekingChange,
}: ReelItemProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [player, setPlayer] = useState<VideoPlayer | null>(null);
  const [positionRevision, setPositionRevision] = useState(0);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [skipFeedback, setSkipFeedback] = useState<'back' | 'forward' | null>(null);
  const [skipFeedbackOpacity] = useState(() => new Animated.Value(0));
  const wasPlayingBeforeScrubRef = useRef(false);
  const isPausedRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoUri = resolveStatusMediaUrl(item.videoUrl);
  const previewUri = resolveStatusMediaUrl(item.videoPreviewUrl);
  const imageUri = resolveStatusMediaUrl(item.imageUrl);
  const avatarUri = resolveStatusMediaUrl(item.author?.avatarUrl);

  const postTime = useMemo(() => formatPostTime(item.createdAt), [item.createdAt]);

  const authorName = item.author?.name ?? item.author?.username ?? item.userId;
  const authorUsername = item.author?.username;
  const showUsername = Boolean(authorUsername && authorUsername !== authorName);

  const handleAuthorPress = useCallback(() => {
    const author = item.author;
    const id = author?.id ?? item.userId;
    if (!id) return;
    router.navigate({
      pathname: '/',
      params: {
        homeTab: 'profile',
        viewUserId: id,
        viewUsername: author?.username ?? '',
        viewName: author?.name ?? '',
        viewAvatarUrl: author?.avatarUrl ?? '',
        viewUserAt: String(Date.now()),
      },
    } as never);
  }, [item, router]);

  const onAuthOrExpired = useCallback(() => {
    void requestStatusMediaRefresh(item.id, getStatusById);
  }, [item.id]);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);


  const scheduleControlsHide = useCallback(() => {
    clearHideTimer();
    if (isPausedRef.current || isScrubbingRef.current) return;
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      if (!isPausedRef.current && !isScrubbingRef.current) {
        setControlsVisible(false);
      }
    }, REELS_CONTROLS_HIDE_MS);
  }, [clearHideTimer]);

  useEffect(() => {
    return () => {
      clearHideTimer();
      if (skipFeedbackTimerRef.current) {
        clearTimeout(skipFeedbackTimerRef.current);
        skipFeedbackTimerRef.current = null;
      }
    };
  }, [clearHideTimer]);

  const [prevIsActive, setPrevIsActive] = useState(isActive);
  if (isActive !== prevIsActive) {
    setPrevIsActive(isActive);
    if (!isActive && controlsVisible) {
      setControlsVisible(false);
    }
  }

  useEffect(() => {
    if (!isActive) {
      clearHideTimer();
      isPausedRef.current = false;
      isScrubbingRef.current = false;
    }
  }, [isActive, clearHideTimer]);

  const handlePlaybackStateChange = useCallback(
    (isPlaying: boolean) => {
      isPausedRef.current = !isPlaying;
      setControlsVisible(true);
      if (isPlaying) {
        scheduleControlsHide();
      } else {
        clearHideTimer();
      }
    },
    [clearHideTimer, scheduleControlsHide]
  );

  const handleSkipBy = useCallback(
    (deltaSeconds: number) => {
      if (!player) return;
      try {
        const current = Number.isFinite(player.currentTime) ? player.currentTime : 0;
        commitPlayerSeek(player, current + deltaSeconds, false);
        setPositionRevision((r) => r + 1);
      } catch {
        setPlayer(null);
        return;
      }

      setControlsVisible(true);
      scheduleControlsHide();

      setSkipFeedback(deltaSeconds < 0 ? 'back' : 'forward');
      skipFeedbackOpacity.stopAnimation();
      skipFeedbackOpacity.setValue(1);
      if (skipFeedbackTimerRef.current) clearTimeout(skipFeedbackTimerRef.current);
      skipFeedbackTimerRef.current = setTimeout(() => {
        skipFeedbackTimerRef.current = null;
        Animated.timing(skipFeedbackOpacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }).start(() => setSkipFeedback(null));
      }, 320);
    },
    [player, scheduleControlsHide, skipFeedbackOpacity]
  );

  const handleSeek = useCallback(
    (targetSeconds: number) => {
      if (!player) return;
      try {
        commitPlayerSeek(player, targetSeconds, wasPlayingBeforeScrubRef.current);
        isPausedRef.current = !wasPlayingBeforeScrubRef.current;
        setPositionRevision((r) => r + 1);
      } catch {
        setPlayer(null);
      }
    },
    [player]
  );

  const handlePlayerError = useCallback(() => {
    setPlayer(null);
  }, []);


  const handleScrubStart = useCallback(() => {
    isScrubbingRef.current = true;
    clearHideTimer();
    setControlsVisible(true);
    if (player) {
      try {
        wasPlayingBeforeScrubRef.current = Boolean(player.playing);
      } catch {
        wasPlayingBeforeScrubRef.current = false;
      }
    } else {
      wasPlayingBeforeScrubRef.current = false;
    }
    onSeekingChange(true);
  }, [player, onSeekingChange, clearHideTimer]);

  const handleScrubEnd = useCallback(() => {
    isScrubbingRef.current = false;
    onSeekingChange(false);
    scheduleControlsHide();
  }, [onSeekingChange, scheduleControlsHide]);

  const bottomInset = Math.max(insets.bottom, 12);
  const authorInitial = (authorName.trim()[0] ?? '?').toUpperCase();
  const posterUri = previewUri ?? imageUri;

  return (
    <View style={[styles.page, { height, backgroundColor: theme.mediaBackground }]}>
      <View style={styles.videoArea}>
        {videoUri && shouldMountVideo ? (
          <StatusVideoPlayer
            uri={videoUri}
            style={styles.video}
            autoplay
            isActive={isActive}
            forwardBufferSeconds={
              isActive ? REELS_ACTIVE_BUFFER_SECONDS : REELS_PRELOAD_BUFFER_SECONDS
            }
            minimalPlayPause
            posterSource={posterUri ? { uri: posterUri } : null}
            contentFit="contain"
            videoId={item.id}
            onAuthOrExpired={onAuthOrExpired}
            onError={handlePlayerError}
            onPlaybackStateChange={handlePlaybackStateChange}
            onPlayerReady={setPlayer}
          />
        ) : posterUri ? (
          <Image source={{ uri: posterUri }} style={styles.video} resizeMode="contain" />
        ) : (
          <View style={styles.mediaFallback}>
            <Text style={[styles.mediaFallbackText, { color: theme.onMedia }]}>
              {videoUri ? '' : 'Video unavailable'}
            </Text>
          </View>
        )}
      </View>

      <View
        style={[
          styles.bottomOverlay,
          {
            height: 200 + bottomInset,
            experimental_backgroundImage: `linear-gradient(to bottom, ${withAlpha(theme.mediaBackground, 0)} 0%, ${withAlpha(theme.mediaBackground, 0.24)} 48%, ${withAlpha(theme.mediaBackground, 0.65)} 100%)`,
          },
        ]}
        pointerEvents="none"
      />

      <View
        style={[
          styles.overlayContent,
          {
            bottom: bottomInset + 36,
            left: 16 + insets.left,
            right: 88 + insets.right,
          },
        ]}
      >
        <View style={styles.creatorRow}>
          <View style={styles.creatorMeta}>
            <Pressable onPress={handleAuthorPress} hitSlop={10} style={styles.namePressable}>
              <Text
                style={[styles.authorName, { color: theme.onMedia }]}
                numberOfLines={1}
              >
                {authorName}
              </Text>
            </Pressable>
            <View style={styles.usernameTimeRow}>
              {showUsername ? (
                <Pressable onPress={handleAuthorPress} hitSlop={10}>
                  <Text
                    style={[
                      styles.authorUsername,
                      { color: withAlpha(theme.onMedia, 0.78) },
                    ]}
                    numberOfLines={1}
                  >
                    @{authorUsername}
                  </Text>
                </Pressable>
              ) : null}
              {postTime ? (
                <Text
                  style={[
                    styles.postTime,
                    { color: withAlpha(theme.onMedia, 0.68) },
                  ]}
                >
                  {showUsername ? `· ${postTime}` : postTime}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
        {item.textContent ? (
          <Text
            style={[
              styles.caption,
              { color: withAlpha(theme.onMedia, 0.94) },
            ]}
            numberOfLines={3}
          >
            {item.textContent}
          </Text>
        ) : null}
      </View>

      {player && isActive && controlsVisible ? (
        <View style={styles.skipControlsOverlay} pointerEvents="box-none">
          <Pressable
            accessibilityLabel="Rewind 5 seconds"
            accessibilityRole="button"
            hitSlop={12}
            onPress={() => handleSkipBy(-REELS_SKIP_SECONDS)}
            style={({ pressed }) => [
              styles.skipBtn,
              { left: 32 + insets.left },
              pressed && styles.skipBtnPressed,
            ]}
          >
            <RotateCcw size={22} color={theme.onMedia} strokeWidth={2.2} />
            <Text style={[styles.skipBtnLabel, { color: theme.onMedia }]}>
              -5s
            </Text>
          </Pressable>

          <Pressable
            accessibilityLabel="Forward 5 seconds"
            accessibilityRole="button"
            hitSlop={12}
            onPress={() => handleSkipBy(REELS_SKIP_SECONDS)}
            style={({ pressed }) => [
              styles.skipBtn,
              { right: 32 + insets.right },
              pressed && styles.skipBtnPressed,
            ]}
          >
            <RotateCw size={22} color={theme.onMedia} strokeWidth={2.2} />
            <Text style={[styles.skipBtnLabel, { color: theme.onMedia }]}>
              +5s
            </Text>
          </Pressable>
        </View>
      ) : null}

      {skipFeedback ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.skipFeedbackPill,
            skipFeedback === 'back'
              ? { left: 32 + insets.left }
              : { right: 32 + insets.right },
            { opacity: skipFeedbackOpacity },
          ]}
        >
          <Text style={[styles.skipFeedbackText, { color: theme.onMedia }]}>
            {skipFeedback === 'back' ? '-5s' : '+5s'}
          </Text>
        </Animated.View>
      ) : null}

      {player && isActive && controlsVisible ? (
        <View
          style={[
            styles.progressBarContainer,
            {
              bottom: bottomInset,
              left: 16 + insets.left,
              right: 16 + insets.right,
            },
          ]}
        >
          <VideoSeekBar
            player={player}
            positionRevision={positionRevision}
            onSeek={handleSeek}
            onScrubStart={handleScrubStart}
            onScrubEnd={handleScrubEnd}
            variant="reels"
          />
        </View>
      ) : null}

      <View
        style={[
          styles.actionBarContainer,
          {
            bottom: bottomInset + 38,
            right: 12 + insets.right,
          },
        ]}
      >
        <View style={styles.actionAvatarWrapper}>
          <Pressable
            accessibilityLabel="Creator profile"
            accessibilityRole="button"
            hitSlop={10}
            onPress={handleAuthorPress}
            style={[
              styles.actionAvatar,
              {
                borderColor: theme.onMedia,
                backgroundColor: withAlpha(theme.primary, 0.28),
              },
            ]}
          >
            {avatarUri ? (
              <Image source={{ uri: avatarUri }} style={styles.actionAvatarImage} />
            ) : (
              <Text style={[styles.actionAvatarInitial, { color: theme.onMedia }]}>
                {authorInitial}
              </Text>
            )}
          </Pressable>
        </View>

        <StatusActions
          item={item}
          theme={theme}
          onToggleLike={onToggleLike}
          onOpenComments={onOpenComments}
          onPressRepost={onPressRepost}
          onShare={onShare}
          onToggleSave={onToggleSave}
          vertical
          onMedia
          iconSize={24}
          shareIcon={
            <SendHorizontal
              size={24}
              color={theme.onMedia}
              strokeWidth={1.9}
            />
          }
        />

        <Pressable
          accessibilityLabel="More options"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onOpenMenu(item)}
          style={({ pressed }) => [
            styles.moreActionBtn,
            pressed && styles.moreActionBtnPressed,
          ]}
        >
          <Ellipsis size={20} color={theme.onMedia} strokeWidth={1.9} />
        </Pressable>
      </View>
    </View>
  );
});

export default function Reels() {
  const theme = useTheme();
  const isFocused = useIsFocused();
  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === 'active'
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setIsAppActive(state === 'active');
    });
    return () => sub.remove();
  }, []);


  const isScreenActive = isFocused && isAppActive;
  const { data: myProfile } = useGetMyProfileQuery(undefined);
  const currentUserId = myProfile?.id ?? '';
  const { chats } = useHomeConversations(currentUserId);
  const [toggleReaction] = useToggleStatusReactionMutation();
  const [saveStatus] = useSaveStatusMutation();
  const [unsaveStatus] = useUnsaveStatusMutation();
  const [repostStatus] = useRepostStatusMutation();
  const [quoteRepostStatus] = useQuoteRepostStatusMutation();
  const [undoRepostStatus] = useUndoRepostStatusMutation();
  const saveInFlightRef = useRef(new Set<string>());
  const repostInFlightRef = useRef(new Set<string>());

  const [items, setItems] = useState<StatusItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [menuTarget, setMenuTarget] = useState<StatusItem | null>(null);
  const [editTarget, setEditTarget] = useState<StatusItem | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [repostTarget, setRepostTarget] = useState<StatusItem | null>(null);
  const [commentsTarget, setCommentsTarget] = useState<{
    postId: string;
    postAuthorId?: string;
  } | null>(null);

  const authorIds = useMemo(
    () => items.map((s) => s.userId).filter(Boolean),
    [items]
  );

  const {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress,
    requestUnmutual,
  } = usePostFriendships({
    currentUserId,
    authorIds,
    activeAuthorId: menuTarget?.userId ?? null,
    isActive: isScreenActive,
  });

  const { height: windowHeight } = useWindowDimensions();
  const [viewportHeight, setViewportHeight] = useState(0);
  const itemHeight = viewportHeight > 0 ? viewportHeight : windowHeight;
  const loadingMoreRef = useRef(false);
  const isFocusedRef = useRef(isFocused);
  const isAppActiveRef = useRef(isAppActive);
  const { isOffline } = useConnectivity();

  const dedupe = useCallback((list: StatusItem[]) => {
    const seen = new Set<string>();
    return list.filter((s) => {
      if (!s?.id || seen.has(s.id)) return false;
      seen.add(s.id);
      return true;
    });
  }, []);


  const fetchPage = useCallback(
    async (nextCursor: string | null, isRefresh = false) => {
      const key = `reels:${nextCursor ?? 'first'}`;
      const res = await runDeduped(key, () =>
        getReels({ cursor: nextCursor, limit: PAGE_SIZE })
      );
      const incoming = Array.isArray(res?.items) ? res.items : [];
      setItems((prev) => {
        const merged = isRefresh ? incoming : [...prev, ...incoming];
        return dedupe(merged);
      });
      setCursor(res.nextCursor);
      setHasMore(res.hasMore);
    },
    [dedupe]
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve()
      .then(() => fetchPage(null, true))
      .then(() => {
        if (active) setLoading(false);
      })
      .catch((e) => {
        if (active) {
          setError(e instanceof Error ? e.message : 'Failed to load reels');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [fetchPage]);

  useEffect(() => {
    isFocusedRef.current = isFocused;
  }, [isFocused]);

  useEffect(() => {
    isAppActiveRef.current = isAppActive;
  }, [isAppActive]);

  useEffect(() => {
    return subscribeStatusSaveState(({ statusId, savedByMe }) => {
      setItems((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (item.id !== statusId || item.savedByMe === savedByMe) return item;
          changed = true;
          return { ...item, savedByMe };
        });
        return changed ? next : prev;
      });
    });
  }, []);


  useEffect(() => {
    return subscribeStatusMediaRefreshed((refreshed) => {
      setItems((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (item.id !== refreshed.id) return item;
          const nextImage = refreshed.imageUrl ?? item.imageUrl;
          const nextVideo = refreshed.videoUrl ?? item.videoUrl;
          const nextPreview = refreshed.videoPreviewUrl ?? item.videoPreviewUrl;

          if (
            nextImage === item.imageUrl &&
            nextVideo === item.videoUrl &&
            nextPreview === item.videoPreviewUrl
          ) {
            return item;
          }

          changed = true;
          return {
            ...item,
            imageUrl: nextImage,
            videoUrl: nextVideo,
            videoPreviewUrl: nextPreview,
          };
        });
        return changed ? next : prev;
      });
    });
  }, []);


  useEffect(() => {
    return subscribeStatusRepostState(({ statusId, repostedByMe, repostCount }) => {
      setItems((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (item.id !== statusId) return item;
          if (item.repostedByMe === repostedByMe && item.repostCount === repostCount) {
            return item;
          }
          changed = true;
          return { ...item, repostedByMe, repostCount };
        });
        return changed ? next : prev;
      });
    });
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || loading) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);

    try {
      await fetchPage(cursor, false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load more');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [cursor, hasMore, loading, fetchPage]);

  const handleViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ReelsViewToken[] }) => {
      const first = viewableItems[0];
      if (typeof first?.index === 'number') setActiveIndex(first.index);
    },
    []
  );

  const getItemLayout = useCallback(
    (_data: ArrayLike<StatusItem> | null | undefined, index: number) => ({
      length: itemHeight,
      offset: itemHeight * index,
      index,
    }),
    [itemHeight]
  );

  const handleToggleSave = useCallback(
    async (item: StatusItem) => {
      const id = item.id;
      if (!id || saveInFlightRef.current.has(id)) return;
      saveInFlightRef.current.add(id);
      const wasSaved = Boolean(item.savedByMe);
      const nextSaved = !wasSaved;
      emitStatusSaveState(id, nextSaved);
      try {
        if (nextSaved) {
          await saveStatus({ statusId: id }).unwrap();
        } else {
          await unsaveStatus({ statusId: id }).unwrap();
        }
      } catch (err) {
        emitStatusSaveState(id, wasSaved);
        const message =
          err &&
          typeof err === 'object' &&
          'data' in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === 'string'
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : 'Could not update saved status.';
        Alert.alert(
          nextSaved ? "Couldn't save post" : "Couldn't unsave post",
          message
        );
      } finally {
        saveInFlightRef.current.delete(id);
      }
    },
    [saveStatus, unsaveStatus]
  );

  const handleRepost = useCallback(
    async (target: StatusItem) => {
      const targetId = target.id;
      if (!targetId || repostInFlightRef.current.has(targetId)) return;
      repostInFlightRef.current.add(targetId);

      const prevReposted = Boolean(target.repostedByMe);
      const prevCount = target.repostCount ?? 0;
      emitStatusRepostState(targetId, true, prevReposted ? prevCount : prevCount + 1);
      try {
        const res = await repostStatus({ statusId: targetId }).unwrap();
        emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
      } catch (err) {
        emitStatusRepostState(targetId, prevReposted, prevCount);
        const message =
          err &&
          typeof err === 'object' &&
          'data' in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === 'string'
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : 'Could not repost.';
        Alert.alert("Couldn't repost", message);
      } finally {
        repostInFlightRef.current.delete(targetId);
      }
    },
    [repostStatus]
  );

  const handleQuoteRepost = useCallback(
    async (target: StatusItem, quoteText: string) => {
      const targetId = target.id;
      if (!targetId || repostInFlightRef.current.has(targetId)) return;
      repostInFlightRef.current.add(targetId);

      const prevReposted = Boolean(target.repostedByMe);
      const prevCount = target.repostCount ?? 0;
      emitStatusRepostState(targetId, true, prevReposted ? prevCount : prevCount + 1);
      try {
        const res = await quoteRepostStatus({
          statusId: targetId,
          quoteText,
        }).unwrap();
        emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
      } catch (err) {
        emitStatusRepostState(targetId, prevReposted, prevCount);
        const message =
          err &&
          typeof err === 'object' &&
          'data' in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === 'string'
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : 'Could not quote repost.';
        Alert.alert("Couldn't quote repost", message);
      } finally {
        repostInFlightRef.current.delete(targetId);
      }
    },
    [quoteRepostStatus]
  );

  const handleUndoRepost = useCallback(
    async (target: StatusItem) => {
      const targetId = target.id;
      if (!targetId || repostInFlightRef.current.has(targetId)) return;
      repostInFlightRef.current.add(targetId);

      const prevReposted = Boolean(target.repostedByMe);
      const prevCount = target.repostCount ?? 0;
      emitStatusRepostState(targetId, false, prevReposted ? Math.max(0, prevCount - 1) : prevCount);
      try {
        const res = await undoRepostStatus({ statusId: targetId }).unwrap();
        emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
      } catch (err) {
        emitStatusRepostState(targetId, prevReposted, prevCount);
        const message =
          err &&
          typeof err === 'object' &&
          'data' in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === 'string'
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : 'Could not undo repost.';
        Alert.alert("Couldn't undo repost", message);
      } finally {
        repostInFlightRef.current.delete(targetId);
      }
    },
    [undoRepostStatus]
  );

  const handleToggleLike = useCallback(
    (item: StatusItem) => {
      const desired = !item.reactedByMe;

      setItems((prev) =>
        prev.map((s) =>
          s.id === item.id
            ? {
                ...s,
                reactedByMe: desired,
                reactionCount: (s.reactionCount ?? 0) + (desired ? 1 : -1),
              }
            : s
        )
      );

      void toggleReaction({ statusId: item.id, reacted: desired }).catch(() => undefined);
    },
    [toggleReaction]
  );

  const closeMenu = useCallback(() => {
    setMenuTarget(null);
  }, []);


  const removeReelLocal = useCallback((statusId: string) => {
    setItems((prev) => {
      const next = prev.filter((s) => s.id !== statusId);
      setActiveIndex((cur) =>
        Math.max(0, Math.min(cur, Math.max(0, next.length - 1)))
      );
      return next;
    });
  }, []);


  const removeReelAuthorLocal = useCallback((userId: string) => {
    setItems((prev) => {
      const next = prev.filter((s) => s.userId !== userId);
      setActiveIndex((cur) =>
        Math.max(0, Math.min(cur, Math.max(0, next.length - 1)))
      );
      return next;
    });
  }, []);


  const handleHideReelPost = useCallback((post: StatusItem) => {
    setItems((prev) => {
      const index = prev.findIndex((s) => s.id === post.id);
      if (index < 0) return prev;

      const next = prev.filter((s) => s.id !== post.id);
      setActiveIndex((cur) =>
        Math.max(0, Math.min(cur, Math.max(0, next.length - 1)))
      );

      void hideFeedPost(post.id).catch(() => {
        setItems((current) =>
          current.some((s) => s.id === post.id)
            ? current
            : [...current.slice(0, index), post, ...current.slice(index)]
        );
      });

      return next;
    });
  }, []);


  const handleUnmutual = useCallback(
    (authorId: string, authorName: string | null | undefined) => {
      requestUnmutual(authorId, authorName);
    },
    [requestUnmutual]
  );

  if (loading) {
    if (__DEV__) console.log('[Reels Screen] Rendering: loading state');
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <ActivityIndicator color={theme.primary} size="large" />
      </View>
    );
  }

  if (error && items.length === 0) {
    if (__DEV__) console.log('[Reels Screen] Rendering: error state', { error, items: items.length });
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <Text style={{ color: theme.text }}>{error}</Text>
        <Pressable onPress={() => fetchPage(null, true)} style={styles.retry}>
          <Text style={{ color: theme.primary }}>Retry</Text>
        </Pressable>
      </View>
    );
  }

  if (items.length === 0) {
    if (__DEV__) console.log('[Reels Screen] Rendering: empty state');
    return (
      <View style={[styles.center, { backgroundColor: theme.background }]}>
        <Text style={{ color: theme.textSecondary }}>No reels yet</Text>
      </View>
    );
  }

  if (__DEV__) {
    console.log('[Reels Screen] Rendering: video list', {
      items: items.length,
      activeIndex,
      loadingMore,
      cursor,
      hasMore,
    });

    items.forEach((item, i) => {
      console.log(`[Reels Screen] item[${i}] id=${item.id} videoUrl=${item.videoUrl ?? 'none'} imageUrl=${item.imageUrl ?? 'none'} author=${item.author?.username ?? item.author?.name ?? item.userId ?? 'none'}`);
    });
  }

  return (
    <View
      style={[styles.root, { backgroundColor: theme.background }]}
      onLayout={(event) => {
        const nextHeight = event.nativeEvent.layout.height;
        if (
          nextHeight > 0 &&
          Math.abs(nextHeight - viewportHeight) > 0.5
        ) {
          setViewportHeight(nextHeight);
        }
      }}
    >
      <FlatList
        style={styles.list}
        data={items}
        extraData={`${activeIndex}:${isScreenActive ? 1 : 0}`}
        keyExtractor={(item) => item.id}
        getItemLayout={getItemLayout}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        scrollEnabled={!isSeeking}
        pagingEnabled
        snapToInterval={itemHeight}
        snapToAlignment="start"
        decelerationRate="fast"
        showsVerticalScrollIndicator={false}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        onViewableItemsChanged={handleViewableItemsChanged}
        viewabilityConfig={REELS_VIEWABILITY_CONFIG}
        renderItem={({ item, index }) => {
          const isActive = index === activeIndex;

          return (
            <ReelItem
              item={item}
              height={itemHeight}
              isActive={isActive && isScreenActive}
              shouldMountVideo={shouldMountReelVideo({
                index,
                activeIndex,
                isScreenActive,
              })}
              theme={theme}
              onToggleLike={handleToggleLike}
              onToggleSave={handleToggleSave}
              onPressRepost={setRepostTarget}
              onOpenComments={(reelItem) => {
                setCommentsTarget({
                  postId: reelItem.id,
                  postAuthorId: reelItem.userId,
                });
              }}
              onShare={(reelItem) => {
                setShareTarget(reelItem);
              }}
              onOpenMenu={setMenuTarget}
              onSeekingChange={setIsSeeking}
            />
          );
        }}
        ListFooterComponent={
          loadingMore ? <ActivityIndicator color={theme.primary} /> : undefined
        }
      />

      <StatusActionSheet
        target={menuTarget}
        currentUserId={currentUserId}
        friendshipStatus={
          menuTarget ? friendshipByUser[menuTarget.userId]?.status : undefined
        }
        friendshipActing={
          menuTarget ? friendshipActingIds.has(menuTarget.userId) : false
        }
        onClose={closeMenu}
        onEditPost={setEditTarget}
        onHidePost={handleHideReelPost}
        onPostDeleted={removeReelLocal}
        onUserBlocked={removeReelAuthorLocal}
        onUnmutual={handleUnmutual}
        onMutualAction={handleFriendshipPress}
      />

      <ShareStatusModal
        visible={Boolean(shareTarget)}
        status={shareTarget}
        chats={chats}
        onClose={() => setShareTarget(null)}
      />

      <RepostModal
        item={repostTarget}
        currentUserId={currentUserId}
        onClose={() => setRepostTarget(null)}
        onRepost={handleRepost}
        onQuoteRepost={handleQuoteRepost}
        onUndoRepost={handleUndoRepost}
      />

      <PostCommentsModal
        visible={Boolean(commentsTarget)}
        postId={commentsTarget?.postId ?? null}
        postAuthorId={commentsTarget?.postAuthorId ?? null}
        onClose={() => setCommentsTarget(null)}
      />

      <EditPostModal
        visible={Boolean(editTarget)}
        post={editTarget}
        currentUserId={currentUserId}
        onClose={() => setEditTarget(null)}
        onSaved={(updated) => {
          setItems((prev) =>
            prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s))
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  retry: { padding: 8 },
  page: { width: '100%', height: '100%', overflow: 'hidden' },
  videoArea: { width: '100%', height: '100%' },
  video: { width: '100%', height: '100%' },
  mediaFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  mediaFallbackText: { fontSize: 15, fontWeight: '600' },
  bottomOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  overlayContent: {
    position: 'absolute',
    gap: 8,
    zIndex: 20,
  },
  creatorRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  creatorMeta: { flexShrink: 1, minWidth: 0, gap: 2 },
  namePressable: { flexShrink: 1, minWidth: 0 },
  usernameTimeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  authorName: {
    fontWeight: '700',
    fontSize: 16,
    letterSpacing: -0.2,
    flexShrink: 1,
    textShadowColor: 'rgba(0, 0, 0, 0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  authorUsername: {
    fontSize: 13,
    fontWeight: '500',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  postTime: {
    fontSize: 12,
    fontWeight: '500',
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  caption: {
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
    textShadowColor: 'rgba(0, 0, 0, 0.5)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  progressBarContainer: {
    position: 'absolute',
    zIndex: 30,
  },
  skipControlsOverlay: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    justifyContent: 'center',
    zIndex: 22,
  },
  skipBtn: {
    position: 'absolute',
    top: '50%',
    transform: [{ translateY: -28 }],
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: withAlpha('#000000', 0.36),
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  skipBtnPressed: {
    backgroundColor: withAlpha('#000000', 0.56),
    transform: [{ translateY: -28 }, { scale: 0.9 }],
  },
  skipBtnLabel: {
    fontSize: 11,
    fontWeight: '700',
    includeFontPadding: false,
  },
  skipFeedbackPill: {
    position: 'absolute',
    top: '50%',
    transform: [{ translateY: -76 }],
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: withAlpha('#000000', 0.62),
    zIndex: 26,
  },
  skipFeedbackText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  actionBarContainer: {
    position: 'absolute',
    alignItems: 'center',
    zIndex: 25,
  },
  moreActionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 36,
    minWidth: 44,
    marginTop: 10,
  },
  moreActionBtnPressed: {
    opacity: 0.55,
    transform: [{ scale: 0.92 }],
  },
  actionAvatarWrapper: {
    position: 'relative',
    alignItems: 'center',
    marginBottom: 10,
  },
  actionAvatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionAvatarImage: {
    width: '100%',
    height: '100%',
  },
  actionAvatarInitial: {
    fontSize: 17,
    fontWeight: '700',
  },
});
