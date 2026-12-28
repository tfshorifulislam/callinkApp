import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { ExternalLink } from 'lucide-react-native';
import type { VideoPlayer } from 'expo-video';
import { useRouter } from 'expo-router';
import { useTheme } from '@/hooks/use-theme';
import { withAlpha } from '@/constants/theme';
import { StatusVideoPlayer, VideoSeekBar } from '@/components/shared/video/StatusVideoPlayer';
import { StatusActions } from '@/components/home/StatusActions';
import { ShareStatusModal } from '@/components/home/ShareStatusModal';
import { PostCommentsModal } from '@/components/home/PostCommentsModal';
import { useHomeConversations } from '@/hooks/use-home-conversations';
import { getReels } from '@/services/api/reels.api';
import { getStatusById, resolveStatusMediaUrl } from '@/services/api/statuses.api';
import { StatusViewBatchCoordinator } from '@/services/api/status-views';
import { requestStatusMediaRefresh, subscribeStatusMediaRefreshed } from '@/services/media/status-media-urls';
import { useGetMyProfileQuery, useToggleStatusReactionMutation, useRecordStatusViewsBatchMutation } from '@/store/api/baseApi';
import { loadPendingStatusViews, savePendingStatusViews, runDeduped } from '@/services/cache/offline-cache';
import type { StatusItem } from '@/types/chat';

const PAGE_SIZE = 10;
const REELS_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 60 };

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

type ReelItemProps = {
  item: StatusItem;
  height: number;
  isActive: boolean;
  theme: ReturnType<typeof useTheme>;
  onToggleLike: (item: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
};

const ReelItem = memo(function ReelItem({
  item,
  height,
  isActive,
  theme,
  onToggleLike,
  onOpenComments,
  onShare,
}: ReelItemProps) {
  const router = useRouter();
  const [player, setPlayer] = useState<VideoPlayer | null>(null);
  const [positionRevision, setPositionRevision] = useState(0);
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

  const handleSeek = useCallback(
    (targetSeconds: number) => {
      if (!player) return;
      const total = player.duration;
      const clamped = Math.min(
        Math.max(targetSeconds, 0),
        Number.isFinite(total) && total > 0 ? total : targetSeconds
      );
      // eslint-disable-next-line react-hooks/immutability
      player.currentTime = clamped;
      setPositionRevision((r) => r + 1);
    },
    [player]
  );

  return (
    <View style={[styles.page, { height, backgroundColor: theme.mediaBackground }]}>
      <View style={styles.videoArea}>
        {videoUri ? (
          <StatusVideoPlayer
            uri={videoUri}
            style={styles.video}
            autoplay
            isActive={isActive}
            posterSource={
              previewUri ? { uri: previewUri } : imageUri ? { uri: imageUri } : null
            }
            contentFit="contain"
            videoId={item.id}
            onAuthOrExpired={onAuthOrExpired}
            onPlayerReady={setPlayer}
          />
        ) : imageUri ? (
          <Image source={{ uri: imageUri }} style={styles.video} resizeMode="cover" />
        ) : (
          <View style={styles.mediaFallback}>
            <Text style={[styles.mediaFallbackText, { color: theme.text }]}>
              Video unavailable
            </Text>
          </View>
        )}
      </View>
      <View style={styles.bottomOverlay}>
        <View style={styles.gradientTop} />
        <View style={styles.gradientMid} />
        <View style={styles.gradientBottom} />
        <View style={styles.overlayContent}>
          <View style={styles.creatorRow}>
            <View style={styles.creatorMeta}>
              <Pressable onPress={handleAuthorPress} hitSlop={8} style={styles.namePressable}>
                <Text style={[styles.authorName, { color: theme.text }]} numberOfLines={1}>{authorName}</Text>
              </Pressable>
              {showUsername ? (
                <Pressable onPress={handleAuthorPress} hitSlop={8}>
                  <Text style={[styles.authorUsername, { color: theme.textSecondary }]} numberOfLines={1}>
                    @{authorUsername}
                  </Text>
                </Pressable>
              ) : null}
              <Text style={[styles.postTime, { color: theme.textSecondary }]}>{postTime}</Text>
            </View>
          </View>
          {item.textContent ? (
            <Text style={[styles.caption, { color: theme.text }]}>{item.textContent}</Text>
          ) : null}
          {player ? (
            <VideoSeekBar
              player={player}
              positionRevision={positionRevision}
              onSeek={handleSeek}
              onScrubStart={() => {}}
              onScrubEnd={() => {}}
            />
          ) : null}
        </View>
      </View>
      <View style={styles.actionBarContainer}>
        {avatarUri ? (
            <Pressable
              accessibilityLabel="Creator profile"
              accessibilityRole="button"
              hitSlop={12}
              onPress={handleAuthorPress}
              style={[styles.actionAvatar, { borderColor: theme.onMedia }]}
            >
            <Image source={{ uri: avatarUri }} style={styles.actionAvatarImage} />
          </Pressable>
        ) : null}
        <StatusActions
          item={item}
          theme={theme}
          onToggleLike={onToggleLike}
          onOpenComments={onOpenComments}
          onShare={onShare}
          vertical
          shareIcon={<ExternalLink size={19} color={theme.text} strokeWidth={1.85} />}
        />
      </View>
    </View>
  );
});

export default function Reels() {
  const theme = useTheme();
  const { data: myProfile } = useGetMyProfileQuery(undefined);
  const currentUserId = myProfile?.id ?? '';
  const { chats } = useHomeConversations(currentUserId);
  const [toggleReaction] = useToggleStatusReactionMutation();
  const [recordViews] = useRecordStatusViewsBatchMutation();

  const [items, setItems] = useState<StatusItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [commentsTarget, setCommentsTarget] = useState<{
    postId: string;
    postAuthorId?: string;
  } | null>(null);
  const { height: windowHeight } = useWindowDimensions();
  const [viewportHeight, setViewportHeight] = useState(0);
  const itemHeight = viewportHeight > 0 ? viewportHeight : windowHeight;
  const loadingMoreRef = useRef(false);
  const coordinatorRef = useRef<StatusViewBatchCoordinator | null>(null);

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
    if (!currentUserId) return;
    const coordinator = new StatusViewBatchCoordinator({
      currentUserId,
      paneActive: true,
      appActive: true,
      persistence: {
        load: () => loadPendingStatusViews(currentUserId),
        save: (snapshot) => savePendingStatusViews(currentUserId, snapshot),
      },
      submitBatch: async (postIds) => {
        const r = await recordViews({ postIds }).unwrap();
        return r.viewCounts;
      },
    });
    coordinatorRef.current = coordinator;
    return () => {
      coordinator.dispose();
      coordinatorRef.current = null;
    };
  }, [currentUserId, recordViews]);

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
      const visible = viewableItems.map((v) => v.item).filter(Boolean) as StatusItem[];
      coordinatorRef.current?.updateVisibleItems(visible);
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
        extraData={activeIndex}
        keyExtractor={(item) => item.id}
        getItemLayout={getItemLayout}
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
              isActive={isActive}
              theme={theme}
              onToggleLike={handleToggleLike}
              onOpenComments={(reelItem) => {
                setCommentsTarget({
                  postId: reelItem.id,
                  postAuthorId: reelItem.userId,
                });
              }}
              onShare={(reelItem) => {
                setShareTarget(reelItem);
              }}
            />
          );
        }}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.primary} /> : undefined}
      />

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
        onClose={() => setCommentsTarget(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  retry: { padding: 8 },
  page: { width: '100%', overflow: 'hidden' },
  video: { flex: 1 },
  videoArea: { flex: 1 },
  mediaFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  mediaFallbackText: { fontSize: 15, fontWeight: '600' },
  actionBarContainer: {
    position: 'absolute',
    right: 14,
    bottom: 130,
    alignItems: 'center',
    gap: 8,
  },
  actionAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    overflow: 'hidden',
  },
  actionAvatarImage: {
    width: '100%',
    height: '100%',
  },
  bottomOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 200,
    overflow: 'hidden',
  },
  gradientTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 90,
  },
  gradientMid: {
    position: 'absolute',
    top: 90,
    left: 0,
    right: 0,
    height: 50,
    backgroundColor: withAlpha('#000000', 0.35),
  },
  gradientBottom: {
    position: 'absolute',
    top: 140,
    left: 0,
    right: 0,
    height: 60,
    backgroundColor: withAlpha('#000000', 0.8),
  },
  overlayContent: {
    position: 'absolute',
    bottom: 0,
    left: 16,
    right: 80,
    gap: 8,
    paddingBottom: 24,
  },
  creatorRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  creatorMeta: { gap: 2, flexShrink: 1, minWidth: 0 },
  namePressable: { flexShrink: 1, minWidth: 0 },
  authorName: { fontWeight: '700', fontSize: 16, flexShrink: 1 },
  authorUsername: { fontSize: 13 },
  postTime: { fontSize: 12 },
  caption: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
});
