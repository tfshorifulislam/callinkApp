import { SymbolView } from 'expo-symbols';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import {
  getPublicStatuses,
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from '@/services/api/statuses.api';
import { runDeduped } from '@/services/cache/offline-cache';
import type { Chat, PaginatedStatuses, StatusAuthor, StatusItem } from '@/types/chat';
import { AvatarBadge } from './AvatarBadge';
import { ShareStatusModal } from './ShareStatusModal';
import { StatusVideoPlayer } from './StatusVideoPlayer';

const PAGE_LIMIT = 10;
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 60 };

type ViewTokenLike = { item: unknown; isViewable: boolean };

const reelKeyExtractor = (item: StatusItem) => item.id;

function formatCount(count: number): string {
  if (count > 99) return '99+';
  return String(count);
}

type ReelsPanelProps = {
  currentUserId: string;
  chats: Chat[];
  isPaneActive: boolean;
  onOpenAuthorProfile?: (author: StatusAuthor) => void;
  onOpenChatWithUser: (userId: string) => void;
};

type ReelItemProps = {
  item: StatusItem;
  height: number;
  isActive: boolean;
  onToggleLike: (item: StatusItem) => void;
  onComment: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
  onAuthorPress: (author: StatusAuthor) => void;
};

const ReelItem = memo(function ReelItem({
  item,
  height,
  isActive,
  onToggleLike,
  onComment,
  onShare,
  onAuthorPress,
}: ReelItemProps) {
  const theme = useTheme();
  const videoUri =
    resolveStatusMediaUrl(item.videoUrl) ?? item.videoUrl ?? undefined;
  const reacted = Boolean(item.reactedByMe);
  const reactionCount = item.reactionCount ?? 0;
  const caption = item.textContent?.trim();

  return (
    <View style={[styles.item, { height, backgroundColor: '#000000' }]}>
      {videoUri ? (
        <StatusVideoPlayer
          uri={videoUri}
          style={styles.videoFill}
          contentFit="cover"
          loop
          muted={false}
          autoplay
          isActive={isActive}
        />
      ) : (
        <View style={styles.centeredFill}>
          <Text style={[styles.fallbackText, { color: theme.textSecondary }]}>
            Video unavailable
          </Text>
        </View>
      )}

      <View style={styles.bottomInfo}>
        <Pressable
          accessibilityLabel={`View profile of ${item.author.name}`}
          accessibilityRole="button"
          hitSlop={4}
          onPress={() => onAuthorPress(item.author)}
          style={styles.authorRow}>
          <AvatarBadge
            uri={item.author.avatarUrl}
            name={item.author.name}
            size={40}
          />
          <Text numberOfLines={1} style={styles.authorName}>
            {item.author.name}
          </Text>
        </Pressable>
        {caption ? (
          <Text numberOfLines={2} style={styles.caption}>
            {caption}
          </Text>
        ) : null}
      </View>

      <View style={styles.actionColumn}>
        <Pressable
          accessibilityLabel={
            reacted ? 'Unlike this video' : 'Like this video'
          }
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onToggleLike(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}>
          <SymbolView
            name={{
              ios: 'heart.fill',
              android: 'favorite',
              web: 'favorite',
            }}
            size={26}
            tintColor={reacted ? Brand.colors.primary : '#FFFFFF'}
          />
          {reactionCount > 0 ? (
            <Text style={styles.actionCount}>{formatCount(reactionCount)}</Text>
          ) : null}
        </Pressable>

        <Pressable
          accessibilityLabel="Message the author"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onComment(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}>
          <SymbolView
            name={{
              ios: 'bubble.left.fill',
              android: 'chat_bubble',
              web: 'chat_bubble',
            }}
            size={26}
            tintColor="#FFFFFF"
          />
        </Pressable>

        <Pressable
          accessibilityLabel="Share this video"
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => onShare(item)}
          style={({ pressed }) => [
            styles.actionButton,
            pressed && styles.actionButtonPressed,
          ]}>
          <SymbolView
            name={{
              ios: 'square.and.arrow.up',
              android: 'share',
              web: 'share',
            }}
            size={26}
            tintColor="#FFFFFF"
          />
        </Pressable>
      </View>
    </View>
  );
});

export function ReelsPanel({
  currentUserId,
  chats,
  isPaneActive,
  onOpenAuthorProfile,
  onOpenChatWithUser,
}: ReelsPanelProps) {
  const theme = useTheme();
  const { height: windowHeight } = useWindowDimensions();
  const [paneHeight, setPaneHeight] = useState(0);
  const itemHeight = paneHeight > 0 ? paneHeight : windowHeight;

  const [items, setItems] = useState<StatusItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === 'active'
  );

  const paginationRef = useRef({ page: 0, totalPages: 1 });
  const loadingMoreRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const itemsRef = useRef<StatusItem[]>([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      setIsAppActive(next === 'active');
    });
    return () => sub.remove();
  }, []);

  const applyResults = useCallback(
    (res: PaginatedStatuses, mode: 'initial' | 'more') => {
      paginationRef.current = {
        page: res.pagination.page,
        totalPages: res.pagination.totalPages,
      };
      if (mode === 'initial') seenIdsRef.current = new Set();
      const additions: StatusItem[] = [];
      for (const candidate of res.items) {
        if (candidate.type !== 'video' || !candidate.videoUrl) continue;
        if (seenIdsRef.current.has(candidate.id)) continue;
        seenIdsRef.current.add(candidate.id);
        additions.push(candidate);
      }
      setItems((prev) => (mode === 'initial' ? additions : [...prev, ...additions]));
      if (mode === 'initial') setActiveId(additions[0]?.id ?? null);
      setError(null);
    },
    []
  );

  const loadPage = useCallback(
    async (pageNum: number, mode: 'initial' | 'more') => {
      if (mode === 'more') {
        if (loadingMoreRef.current) return;
        loadingMoreRef.current = true;
        setLoadingMore(true);
      }
      try {
        const res = await runDeduped(`reels:videos:${pageNum}:${PAGE_LIMIT}`, () =>
          getPublicStatuses({ page: pageNum, limit: PAGE_LIMIT, type: 'video' })
        );
        applyResults(res, mode);
      } catch {
        if (mode === 'initial') setError("Couldn't load reels");
      } finally {
        if (mode === 'more') {
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
        setLoading(false);
      }
    },
    [applyResults]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await runDeduped(`reels:videos:1:${PAGE_LIMIT}`, () =>
          getPublicStatuses({ page: 1, limit: PAGE_LIMIT, type: 'video' })
        );
        if (cancelled) return;
        applyResults(res, 'initial');
      } catch {
        if (!cancelled) setError("Couldn't load reels");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyResults]);

  const handleEndReached = useCallback(() => {
    const { page, totalPages } = paginationRef.current;
    if (page >= totalPages) return;
    void loadPage(page + 1, 'more');
  }, [loadPage]);

  const handleViewableItemsChanged = useCallback(
    ({ changed }: { viewableItems: ViewTokenLike[]; changed: ViewTokenLike[] }) => {
      const visible = changed.find((entry) => entry.isViewable);
      const next = visible?.item as StatusItem | undefined;
      if (next?.id) setActiveId(next.id);
    },
    []
  );

  const handleToggleLike = useCallback(async (item: StatusItem) => {
    const current = itemsRef.current.find((i) => i.id === item.id) ?? item;
    const nextReacted = !current.reactedByMe;
    const prevCount = current.reactionCount ?? 0;
    const optimisticCount = Math.max(0, prevCount + (nextReacted ? 1 : -1));
    setItems((prev) =>
      prev.map((i) =>
        i.id === item.id
          ? { ...i, reactedByMe: nextReacted, reactionCount: optimisticCount }
          : i
      )
    );
    try {
      const res = await toggleStatusReaction(item.id, nextReacted);
      setItems((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? { ...i, reactionCount: res.reactionCount, reactedByMe: res.reactedByMe }
            : i
        )
      );
    } catch {
      setItems((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? { ...i, reactionCount: prevCount, reactedByMe: current.reactedByMe }
            : i
        )
      );
    }
  }, []);

  // No comments API exists in the app/backend, so Comment reuses the
  // existing per-post flow: opening a DM with the video's author.
  const handleComment = useCallback(
    (item: StatusItem) => {
      if (item.userId && item.userId !== currentUserId) {
        onOpenChatWithUser(item.userId);
      }
    },
    [currentUserId, onOpenChatWithUser]
  );

  const handleShare = useCallback((item: StatusItem) => {
    setShareTarget(item);
  }, []);

  const handleAuthorPress = useCallback(
    (author: StatusAuthor) => {
      onOpenAuthorProfile?.(author);
    },
    [onOpenAuthorProfile]
  );

  const renderReelItem = useCallback(
    ({ item }: { item: StatusItem }) => (
      <ReelItem
        item={item}
        height={itemHeight}
        isActive={
          isPaneActive && isAppActive && activeId === item.id
        }
        onToggleLike={handleToggleLike}
        onComment={handleComment}
        onShare={handleShare}
        onAuthorPress={handleAuthorPress}
      />
    ),
    [
      itemHeight,
      isPaneActive,
      isAppActive,
      activeId,
      handleToggleLike,
      handleComment,
      handleShare,
      handleAuthorPress,
    ]
  );

  const getItemLayout = useCallback(
    (_data: ArrayLike<StatusItem> | null | undefined, index: number) => ({
      length: itemHeight,
      offset: itemHeight * index,
      index,
    }),
    [itemHeight]
  );

  const listFooter = loadingMore ? (
    <View style={styles.footerLoading}>
      <ActivityIndicator color={Brand.colors.primary} />
    </View>
  ) : undefined;

  return (
    <View
      style={[styles.container, { backgroundColor: '#000000' }]}
      onLayout={(event) => setPaneHeight(event.nativeEvent.layout.height)}>
      {loading && items.length === 0 ? (
        <View style={styles.centered}>
          <ActivityIndicator color={Brand.colors.primary} />
        </View>
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>{error}</Text>
          <Pressable
            onPress={() => void loadPage(1, 'initial')}
            style={[styles.retryButton, { borderColor: theme.border }]}>
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={reelKeyExtractor}
          renderItem={renderReelItem}
          getItemLayout={getItemLayout}
          pagingEnabled
          snapToInterval={itemHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          initialNumToRender={2}
          windowSize={3}
          maxToRenderPerBatch={2}
          removeClippedSubviews={Platform.OS === 'android'}
          onViewableItemsChanged={handleViewableItemsChanged}
          viewabilityConfig={VIEWABILITY_CONFIG}
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.6}
          ListFooterComponent={listFooter}
          ListEmptyComponent={
            <View style={styles.centeredFill}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                No videos yet
              </Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Videos posted on QMeet will appear here.
              </Text>
            </View>
          }
        />
      )}

      <ShareStatusModal
        visible={shareTarget !== null}
        status={shareTarget}
        chats={chats}
        onClose={() => setShareTarget(null)}
      />
    </View>
  );
}

const textShadow = {
  textShadowColor: 'rgba(0,0,0,0.55)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 3,
} as const;

const styles = StyleSheet.create({
  container: { flex: 1 },
  item: { width: '100%', overflow: 'hidden' },
  videoFill: { flex: 1 },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 10,
    justifyContent: 'center',
    padding: 24,
  },
  centeredFill: {
    alignItems: 'center',
    flex: 1,
    gap: 6,
    justifyContent: 'center',
    padding: 24,
  },
  fallbackText: { fontSize: 13 },
  bottomInfo: {
    bottom: 20,
    left: 14,
    position: 'absolute',
    right: 86,
  },
  authorRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  authorName: {
    ...textShadow,
    color: '#FFFFFF',
    flexShrink: 1,
    fontSize: 15,
    fontWeight: '700',
  },
  caption: {
    ...textShadow,
    color: '#FFFFFF',
    fontSize: 13,
    lineHeight: 17,
    marginTop: 8,
  },
  actionColumn: {
    alignItems: 'center',
    bottom: 20,
    gap: 18,
    position: 'absolute',
    right: 10,
  },
  actionButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
    borderRadius: 999,
    minHeight: 48,
    minWidth: 48,
    padding: 10,
  },
  actionButtonPressed: { opacity: 0.75 },
  actionCount: {
    ...textShadow,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  footerLoading: { paddingVertical: 16 },
  emptyTitle: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 13, textAlign: 'center' },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: { fontSize: 13, fontWeight: '600' },
});
