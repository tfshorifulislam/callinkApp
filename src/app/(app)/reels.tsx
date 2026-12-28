import { useCallback, useEffect, useRef, useState } from 'react';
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
import { useTheme } from '@/hooks/use-theme';
import { StatusVideoPlayer } from '@/components/shared/video/StatusVideoPlayer';
import { StatusActions } from '@/components/home/StatusActions';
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

export default function Reels() {
  const theme = useTheme();
  const { data: myProfile } = useGetMyProfileQuery(undefined);
  const currentUserId = myProfile?.id ?? '';
  const [toggleReaction] = useToggleStatusReactionMutation();
  const [recordViews] = useRecordStatusViewsBatchMutation();

  const [items, setItems] = useState<StatusItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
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
      style={styles.root}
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
          const videoUri = resolveStatusMediaUrl(item.videoUrl);
          const previewUri = resolveStatusMediaUrl(item.videoPreviewUrl);
          const imageUri = resolveStatusMediaUrl(item.imageUrl);
          const avatarUri = resolveStatusMediaUrl(item.author?.avatarUrl);
          return (
            <View style={[styles.page, { height: itemHeight }]}>
              {videoUri ? (
                <StatusVideoPlayer
                  uri={videoUri}
                  style={styles.video}
                  autoplay
                  isActive={isActive}
                  posterSource={previewUri ? { uri: previewUri } : imageUri ? { uri: imageUri } : null}
                  contentFit="cover"
                  videoId={item.id}
                  onAuthOrExpired={() => {
                    void requestStatusMediaRefresh(item.id, getStatusById);
                  }}
                />
              ) : imageUri ? (
                <Image source={{ uri: imageUri }} style={styles.video} resizeMode="cover" />
              ) : (
                <View style={styles.mediaFallback}>
                  <Text style={styles.mediaFallbackText}>Video unavailable</Text>
                </View>
              )}
              <View style={styles.overlay}>
                <View style={styles.creatorRow}>
                  {avatarUri ? (
                    <Image source={{ uri: avatarUri }} style={styles.avatar} />
                  ) : null}
                  <Text style={styles.username}>{item.author?.username ?? item.author?.name ?? item.userId}</Text>
                </View>
                {item.textContent ? <Text style={styles.caption}>{item.textContent}</Text> : null}
                <StatusActions
                  item={item}
                  theme={theme}
                  onToggleLike={handleToggleLike}
                  onOpenComments={() => {}}
                  onShare={() => {}}
                />
              </View>
            </View>
          );
        }}
        ListFooterComponent={loadingMore ? <ActivityIndicator color={theme.primary} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  list: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  retry: { padding: 8 },
  page: { width: '100%', backgroundColor: '#000', overflow: 'hidden' },
  video: { width: '100%', height: '100%' },
  mediaFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  mediaFallbackText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  overlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 24,
    gap: 8,
  },
  creatorRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  avatar: { width: 36, height: 36, borderRadius: 18 },
  username: { color: '#fff', fontWeight: '700' },
  caption: { color: '#fff' },
});
