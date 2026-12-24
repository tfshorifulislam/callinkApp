import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  EllipsisVertical,
  MessageSquareShare,
  Mic,
  SwitchCamera,
  View as LucideView,
} from 'lucide-react-native';
import { SymbolView } from 'expo-symbols';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { FeedSkeleton } from '@/components/shared/SkeletonLayouts';
import { Brand } from '@/constants/brand';
import { usePostFriendships, type PostFriendshipStatus } from '@/hooks/use-post-friendships';
import { useTheme } from '@/hooks/use-theme';
import type { Chat, SparkItem } from '@/types/chat';
import { appendFeedItems, FeedSessionController } from '@/services/api/feed-session';
import {
  deleteSpark,
  getSpark,
  getSparkFeed,
  resolveSparkMediaUrl,
  shareSpark,
} from '@/services/api/sparks.api';
import { blockUser, reportUser } from '@/services/api/users.api';
import { ContributeModal } from './ContributeModal';
import { ShareStatusModal } from './ShareStatusModal';
import { StatusAudioPlayer } from './StatusAudioPlayer';

const FEED_PAGE_SIZE = 10;
const MENU_WIDTH = 220;
const MENU_HEIGHT = 48;
const MENU_MARGIN = 12;
const MENU_GAP = 8;

type MenuAnchorNode = {
  measureInWindow: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
};

const REPORT_REASONS = [
  'Spam',
  'Harassment',
  'Impersonation',
  'Inappropriate content',
  'Scam or fraud',
  'Other',
] as const;

type SparkPanelProps = {
  chats: Chat[];
  refreshKey?: number;
  isOffline?: boolean;
  currentUserId?: string;
  authorUserId?: string;
  authorUserIds?: string[];
  focusSparkId?: string | null;
  hideFeedHeader?: boolean;
  listHeaderComponent?: ReactElement;
};

function formatSparkTime(iso: string): string {
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

type SparkCardProps = {
  spark: SparkItem;
  currentUserId: string;
  friendshipStatus: PostFriendshipStatus | undefined;
  isActing: boolean;
  onContribute: (spark: SparkItem) => void;
  onViewContributions: (spark: SparkItem) => void;
  onShare: (spark: SparkItem) => void;
  onOpenMenu: (spark: SparkItem) => void;
  onFriendshipPress: (authorId: string) => void;
  registerMenuButton: (id: string, node: MenuAnchorNode | null) => void;
};

const SparkCard = memo(function SparkCard({
  spark,
  currentUserId,
  friendshipStatus,
  isActing,
  onContribute,
  onViewContributions,
  onShare,
  onOpenMenu,
  onFriendshipPress,
  registerMenuButton,
}: SparkCardProps) {
  const theme = useTheme();
  const imageUri = resolveSparkMediaUrl(spark.imageUrl);
  const audioUri = resolveSparkMediaUrl(spark.audioUrl);
  const isAudio = spark.type === 'audio';
  const username = spark.author.username.replace(/^@/, '');
  const isOwnPost = spark.userId === currentUserId;
  const mutualLabel =
    friendshipStatus === 'pending_outgoing'
      ? 'Requested'
      : friendshipStatus === 'pending_incoming'
        ? 'Accept'
        : 'Mutual';
  const showMutualButton =
    !isOwnPost &&
    friendshipStatus !== undefined &&
    friendshipStatus !== 'mutual';

  return (
    <View style={styles.postItem}>
      <View style={styles.cardHeader}>
        <AvatarBadge uri={spark.author.avatarUrl} name={spark.author.name} size={32} />
        <View style={styles.authorInfo}>
          <Text style={[styles.authorName, { color: theme.text }]}>
            {spark.author.name}
          </Text>
          <Text style={[styles.authorMeta, { color: theme.textSecondary }]}>
            @{username} · {formatSparkTime(spark.createdAt)}
          </Text>
        </View>
        {isAudio ? (
          <View style={[styles.typeBadge, { backgroundColor: theme.brandSoft }]}>
            <Mic size={14} color={Brand.colors.primary} />
          </View>
        ) : null}
        {showMutualButton ? (
          <Pressable
            accessibilityLabel={mutualLabel}
            accessibilityRole="button"
            accessibilityState={{ disabled: isActing }}
            disabled={isActing}
            hitSlop={10}
            onPress={() => onFriendshipPress(spark.userId)}
            style={styles.mutualButton}
          >
            <Text
              style={[
                styles.mutualButtonText,
                {
                  color:
                    friendshipStatus === 'pending_outgoing'
                      ? theme.textSecondary
                      : theme.text,
                  opacity: isActing ? 0.6 : 1,
                },
              ]}
            >
              {mutualLabel}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          ref={(node) => registerMenuButton(spark.id, node)}
          accessibilityLabel="Spark options"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => onOpenMenu(spark)}
          style={styles.postMenuButton}>
          <EllipsisVertical size={22} color={theme.textSecondary} />
        </Pressable>
      </View>

      {isAudio ? (
        <View style={[styles.mediaContainer, { backgroundColor: '#000000' }]}>
          <View style={styles.audioPoster}>
            {spark.caption && spark.caption.trim() ? (
              <Text
                numberOfLines={2}
                style={[styles.audioTitle, { color: '#FFFFFF' }]}
              >
                {spark.caption}
              </Text>
            ) : null}
            {typeof spark.audioDurationSeconds === 'number' ? (
              <Text style={[styles.durationText, { color: 'rgba(255,255,255,0.85)' }]}>
                {Math.floor(spark.audioDurationSeconds / 60)}:{String(
                  Math.floor(spark.audioDurationSeconds % 60)
                ).padStart(2, '0')}
              </Text>
            ) : null}
          </View>
          {audioUri ? (
            <StatusAudioPlayer
              postId={`spark:${spark.id}`}
              audioUrl={audioUri}
              durationSeconds={spark.audioDurationSeconds}
              waveform={spark.audioWaveform}
              eagerLoad
            />
          ) : null}
        </View>
      ) : (
        <View style={styles.mediaContainer}>
          {imageUri ? (
            <Image
              source={{ uri: imageUri }}
              style={styles.mediaImage}
              contentFit="cover"
              transition={200}
            />
          ) : (
            <View style={[styles.mediaImage, styles.mediaPlaceholder]} />
          )}
        </View>
      )}

      {spark.caption && spark.caption.trim() ? (
        <Text style={[styles.caption, { color: theme.text }]}>{spark.caption}</Text>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityLabel="Share"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => onShare(spark)}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          <MessageSquareShare size={22} color={theme.text} />
        </Pressable>

        <Pressable
          accessibilityLabel="View Contributions"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => onViewContributions(spark)}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          <LucideView size={22} color={theme.text} />
        </Pressable>

        <Pressable
          accessibilityLabel="Contribute"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => onContribute(spark)}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          <SwitchCamera size={22} color={theme.text} />
        </Pressable>
      </View>

      <View style={[styles.postSeparator, { backgroundColor: theme.border }]} />
    </View>
  );
});

function SparkPanelInner({
  chats,
  refreshKey = 0,
  isOffline = false,
  currentUserId = '',
  authorUserId,
  authorUserIds,
  focusSparkId,
  hideFeedHeader = false,
  listHeaderComponent,
}: SparkPanelProps) {
  const theme = useTheme();
  const router = useRouter();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const sessionRef = useRef(new FeedSessionController()).current;
  const authorKey = (authorUserIds ?? (authorUserId ? [authorUserId] : [])).join(
    ","
  );
  const resolvedAuthorIds = useMemo(
    () =>
      authorUserIds && authorUserIds.length > 0
        ? authorUserIds
        : authorUserId
          ? [authorUserId]
          : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [authorKey]
  );

  const [items, setItems] = useState<SparkItem[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cursorRef = useRef<string | null>(null);
  const hasMoreRef = useRef(true);
  const loadingMoreRef = useRef(false);
  const loadedRef = useRef(false);
  const pendingFocusRef = useRef<string | null>(null);

  const [contributingSpark, setContributingSpark] = useState<SparkItem | null>(null);
  const [shareTarget, setShareTarget] = useState<SparkItem | null>(null);
  const [menuTarget, setMenuTarget] = useState<SparkItem | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const hiddenSparkIdsRef = useRef<Set<string>>(new Set());
  const menuButtonRefs = useRef<Map<string, MenuAnchorNode>>(new Map());

  const authorIds = useMemo(() => items.map((item) => item.userId), [items]);
  const {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress,
    requestUnmutual,
  } = usePostFriendships({
    currentUserId,
    authorIds,
  });

  const withoutHiddenSparks = useCallback(
    (list: SparkItem[]): SparkItem[] => {
      if (hiddenSparkIdsRef.current.size === 0) return list;
      return list.filter(
        (item) => !hiddenSparkIdsRef.current.has(item.id)
      );
    },
    []
  );

  const fetchFirstPage = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const seq = sessionRef.beginFirstPageLoad(mode === 'refresh');
      if (mode === 'refresh') setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const page = await getSparkFeed({
          limit: FEED_PAGE_SIZE,
          userIds: resolvedAuthorIds,
        });
        if (!sessionRef.canCommitFirstPage(seq)) return;
        setItems(withoutHiddenSparks(page.items));
        cursorRef.current = page.nextCursor;
        hasMoreRef.current = page.hasMore;
        setHasMore(page.hasMore);
        loadedRef.current = true;
        sessionRef.finishFirstPageLoad(seq);
      } catch (err) {
        if (!sessionRef.canCommitFirstPage(seq)) return;
        setError(
          err instanceof Error ? err.message : 'Could not load Sparks.'
        );
        sessionRef.finishFirstPageLoad(seq);
      } finally {
        if (sessionRef.canCommitFirstPage(seq)) {
          if (mode === 'refresh') setRefreshing(false);
          else setLoading(false);
        }
      }
    },
    [resolvedAuthorIds, sessionRef, withoutHiddenSparks]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchFirstPage('initial');
  }, [fetchFirstPage, refreshKey]);

  useEffect(() => {
    if (!focusSparkId) return;
    pendingFocusRef.current = focusSparkId;
  }, [focusSparkId]);

  useEffect(() => {
    if (loading || !loadedRef.current) return;
    const focusId = pendingFocusRef.current;
    if (!focusId) return;
    pendingFocusRef.current = null;
    let cancelled = false;
    void (async () => {
      try {
        const spark = await getSpark(focusId);
        if (cancelled) return;
        if (hiddenSparkIdsRef.current.has(spark.id)) return;
        if (resolvedAuthorIds && resolvedAuthorIds.length > 0) {
          if (!resolvedAuthorIds.includes(spark.userId)) return;
        }
        setItems((prev) =>
          prev.some((item) => item.id === spark.id)
            ? prev
            : [spark, ...prev]
        );
      } catch {
        // Focused Spark may be unavailable; silently skip.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loading, items, resolvedAuthorIds]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMoreRef.current || !cursorRef.current) {
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const { feedSeq, moreSeq } = sessionRef.beginLoadMore();
    try {
      const page = await getSparkFeed({
        cursor: cursorRef.current,
        limit: FEED_PAGE_SIZE,
        userIds: resolvedAuthorIds,
      });
      if (!sessionRef.canCommitLoadMore(feedSeq, moreSeq)) return;
      setItems((prev) =>
        appendFeedItems(prev, page.items, hiddenSparkIdsRef.current)
      );
      cursorRef.current = page.nextCursor;
      hasMoreRef.current = page.hasMore;
      setHasMore(page.hasMore);
    } catch (err) {
      if (sessionRef.canCommitLoadMore(feedSeq, moreSeq)) {
        setError(
          err instanceof Error ? err.message : 'Could not load more Sparks.'
        );
      }
    } finally {
      sessionRef.finishLoadMore(moreSeq);
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [resolvedAuthorIds, sessionRef]);

  const handleContribute = useCallback((spark: SparkItem) => {
    setContributingSpark(spark);
  }, []);

  const handleViewContributions = useCallback((spark: SparkItem) => {
    void router.push({
      pathname: '/spark-contributions' as never,
      params: { sparkId: spark.id },
    });
  }, [router]);

  const handleShare = useCallback((spark: SparkItem) => {
    setShareTarget(spark);
  }, []);

  const handleContributed = useCallback((sparkId: string, count: number) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === sparkId
          ? { ...item, contributionCount: count, contributedByMe: true }
          : item
      )
    );
  }, []);

  const handleCloseContributor = useCallback(() => {
    setContributingSpark(null);
  }, []);

  const handleCloseShare = useCallback(() => {
    setShareTarget(null);
  }, []);

const handleShareConfirmed = useCallback(
  async (conversationIds: string[]) => {
    if (!shareTarget) return;
    await shareSpark(shareTarget.id, conversationIds);
  },
  [shareTarget]
);

  const closeMenu = useCallback(() => {
    setMenuTarget(null);
    setMenuAnchor(null);
  }, []);

  const openMenu = useCallback((item: SparkItem) => {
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

  const registerMenuButton = useCallback(
    (id: string, node: MenuAnchorNode | null) => {
      if (node) menuButtonRefs.current.set(id, node);
      else menuButtonRefs.current.delete(id);
    },
    []
  );

  const hideSparkLocally = useCallback((item: SparkItem) => {
    hiddenSparkIdsRef.current.add(item.id);
    setItems((prev) => prev.filter((s) => s.id !== item.id));
  }, []);

  const confirmDeleteSpark = useCallback((item: SparkItem) => {
    closeMenu();
    Alert.alert(
      'Delete post?',
      'This post will be removed for everyone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await deleteSpark(item.id);
                setItems((prev) => prev.filter((s) => s.id !== item.id));
              } catch (err) {
                Alert.alert(
                  'Could not delete',
                  err instanceof Error ? err.message : 'Please try again.'
                );
              }
            })();
          },
        },
      ]
    );
  }, [closeMenu]);

  const handleReportSpark = useCallback((item: SparkItem) => {
    closeMenu();
    Alert.alert('Report', 'Choose a reason', [
      ...REPORT_REASONS.map((reason) => ({
        text: reason,
        onPress: () => {
          void reportUser(item.userId, {
            reason,
            details: `Reported from Spark (spark ${item.id})`,
          })
            .then(() => {
              Alert.alert(
                'Report submitted',
                'Thank you. Our team will review your report.'
              );
            })
            .catch((err) => {
              Alert.alert(
                'Report failed',
                err instanceof Error ? err.message : 'Could not submit report.'
              );
            });
        },
      })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  }, [closeMenu]);

  const confirmHideUser = useCallback((item: SparkItem) => {
    closeMenu();
    Alert.alert(
      'Block user?',
      "You won't be able to see each other's posts or message and call this user.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block User',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await blockUser(item.userId);
                setItems((prev) => prev.filter((s) => s.userId !== item.userId));
                Alert.alert(
                  'User blocked',
                  'This user has been blocked.'
                );
              } catch (err) {
                Alert.alert(
                  'Could not block user',
                  err instanceof Error ? err.message : 'Please try again.'
                );
              }
            })();
          },
        },
      ]
    );
  }, [closeMenu]);

  const handleUnmutualFromMenu = useCallback(
    (item: SparkItem) => {
      closeMenu();
      requestUnmutual(item.userId, item.author.name);
    },
    [closeMenu, requestUnmutual]
  );

  const renderItem = useCallback(
    ({ item }: { item: SparkItem }) => (
      <SparkCard
        spark={item}
        currentUserId={currentUserId}
        friendshipStatus={friendshipByUser[item.userId]?.status}
        isActing={friendshipActingIds.has(item.userId)}
        onContribute={handleContribute}
        onViewContributions={handleViewContributions}
        onShare={handleShare}
        onOpenMenu={openMenu}
        onFriendshipPress={handleFriendshipPress}
        registerMenuButton={registerMenuButton}
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentUserId, handleContribute, handleShare, handleViewContributions, handleFriendshipPress, openMenu, registerMenuButton]
  );

const keyExtractor = useCallback((item: SparkItem) => item.id, []);

const menuIsOwn = Boolean(menuTarget && menuTarget.userId === currentUserId);
const menuItemCount = menuTarget
  ? menuIsOwn
    ? 2
    : 3 +
      (friendshipByUser[menuTarget.userId]?.status === 'mutual' ? 1 : 0)
  : 0;
const menuVisibleHeight = menuItemCount * MENU_HEIGHT;
const effectiveAnchor = menuAnchor ?? {
  x: windowWidth,
  y: MENU_MARGIN + 56,
  width: 0,
  height: 0,
};
const menuLeft = Math.min(
  Math.max(effectiveAnchor.x + effectiveAnchor.width - MENU_WIDTH, MENU_MARGIN),
  Math.max(MENU_MARGIN, windowWidth - MENU_WIDTH - MENU_MARGIN)
);
const belowMenuTop = effectiveAnchor.y + effectiveAnchor.height + MENU_GAP;
const rawMenuTop =
  belowMenuTop + menuVisibleHeight <= windowHeight - MENU_MARGIN
    ? belowMenuTop
    : effectiveAnchor.y - menuVisibleHeight - MENU_GAP;
const menuTop = Math.min(
  Math.max(rawMenuTop, MENU_MARGIN),
  Math.max(MENU_MARGIN, windowHeight - menuVisibleHeight - MENU_MARGIN)
);

const showOfflineBanner = isOffline && items.length > 0;

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      {!hideFeedHeader ? (
        <View style={styles.panelHeader}>
          <View style={styles.headerTextWrap}>
            <Text style={[styles.headerTitle, { color: theme.text }]}>QMeet</Text>
            <Text style={[styles.headerSubtitle, { color: theme.textSecondary }]}>
              Image and audio Sparks from your community
            </Text>
          </View>
          <View style={styles.headerRight}>
            <Pressable
              accessibilityLabel="Mutual"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => router.push('/mutual')}
            >
              <SymbolView
                name={{
                  ios: 'person.2.fill',
                  android: 'people',
                  web: 'people',
                }}
                size={22}
                tintColor={theme.text}
              />
            </Pressable>
            <Pressable
              accessibilityLabel="Notifications"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => router.push('/notifications')}
            >
              <SymbolView
                name={{
                  ios: 'bell.fill',
                  android: 'notifications',
                  web: 'notifications',
                }}
                size={22}
                tintColor={theme.text}
              />
            </Pressable>
          </View>
        </View>
      ) : null}

      {showOfflineBanner ? (
        <View style={styles.offlineBanner}>
          <Text style={[styles.offlineText, { color: theme.textSecondary }]}>
            You are offline. Showing already loaded Sparks.
          </Text>
        </View>
      ) : null}

      {loading && items.length === 0 ? (
        <FeedSkeleton count={3} />
      ) : error && items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.errorTitle, { color: theme.error }]}>
            Could not load Sparks
          </Text>
          <Text
            numberOfLines={3}
            style={[styles.errorText, { color: theme.textSecondary }]}
          >
            {error}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => void fetchFirstPage('refresh')}
            style={styles.retryBtn}>
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            No Sparks yet
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            Be the first to share a photo or an audio Spark.
          </Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          initialNumToRender={5}
          windowSize={7}
          maxToRenderPerBatch={4}
          updateCellsBatchingPeriod={50}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              onRefresh={() => void fetchFirstPage('refresh')}
              refreshing={refreshing}
              tintColor={Brand.colors.primary}
            />
          }
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.5}
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator color={Brand.colors.primary} />
              </View>
            ) : hasMore ? undefined : (
              <Text style={[styles.endText, { color: theme.textSecondary }]}>
                You are all caught up
              </Text>
            )
          }
          ListHeaderComponent={listHeaderComponent}
        />
      )}

      <ContributeModal
        visible={Boolean(contributingSpark)}
        onClose={handleCloseContributor}
        sparkId={contributingSpark?.id ?? ''}
        sparkType={contributingSpark?.type ?? 'image'}
        onContributed={(count) => {
          if (contributingSpark) handleContributed(contributingSpark.id, count);
        }}
      />

<ShareStatusModal
  visible={Boolean(shareTarget)}
  status={shareTarget}
  chats={chats}
  onClose={handleCloseShare}
  sparkId={shareTarget?.id}
  onShareSpark={handleShareConfirmed}
  />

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
              onPress={() => hideSparkLocally(menuTarget)}
              style={styles.menuItem}
            >
              <Text style={[styles.menuItemText, { color: theme.text }]}>
                Hide Post
              </Text>
            </Pressable>
            {menuIsOwn ? (
              <Pressable
                onPress={() => confirmDeleteSpark(menuTarget)}
                style={styles.menuItem}
              >
                <Text style={[styles.menuItemDanger, { color: theme.error }]}>
                  Delete Post
                </Text>
              </Pressable>
            ) : (
              <>
                {friendshipByUser[menuTarget.userId]?.status === 'mutual' ? (
                  <Pressable
                    disabled={friendshipActingIds.has(menuTarget.userId)}
                    onPress={() => handleUnmutualFromMenu(menuTarget)}
                    style={styles.menuItem}
                  >
                    <Text
                      style={[
                        styles.menuItemText,
                        {
                          color: theme.text,
                          opacity: friendshipActingIds.has(
                            menuTarget.userId
                          )
                            ? 0.5
                            : 1,
                        },
                      ]}
                    >
                      Unmutual
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  onPress={() => handleReportSpark(menuTarget)}
                  style={styles.menuItem}
                >
                  <Text style={[styles.menuItemText, { color: theme.text }]}>
                    Report
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => confirmHideUser(menuTarget)}
                  style={styles.menuItem}
                >
                  <Text style={[styles.menuItemDanger, { color: theme.error }]}>
                    Block User
                  </Text>
                </Pressable>
              </>
            )}
          </>
        ) : null}
      </View>
    </View>
  </Modal>
</View>
  );
}

export const SparkPanel = memo(SparkPanelInner);

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  panelHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 8,
  },
  headerTextWrap: {
    flex: 1,
    gap: 2,
    paddingRight: 8,
  },
  headerRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  headerSubtitle: {
    fontSize: 12,
  },
  offlineBanner: {
    alignItems: 'center',
    borderRadius: 10,
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  offlineText: {
    fontSize: 12,
  },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 12,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  loadingText: {
    fontSize: 13,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 13,
    textAlign: 'center',
  },
  retryBtn: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 13,
    textAlign: 'center',
  },
  listContent: {
    paddingBottom: 24,
  },
  postItem: {
    width: '100%',
  },
  cardHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  authorInfo: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  authorName: {
    fontSize: 14,
    fontWeight: '700',
  },
  authorMeta: {
    fontSize: 11,
  },
  typeBadge: {
    alignItems: 'center',
    borderRadius: 20,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  mutualButton: {
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  mutualButtonText: {
    fontSize: 13,
    fontWeight: '600',
  },
  postMenuButton: {
    alignItems: 'center',
    borderRadius: 10,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  mediaContainer: {
    backgroundColor: '#000000',
    width: '100%',
  },
  mediaImage: {
    aspectRatio: 1,
    width: '100%',
  },
  mediaPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  audioPoster: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  audioTitle: {
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  durationText: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 4,
  },
  caption: {
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  actions: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
  },
  postSeparator: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  footerLoader: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  endText: {
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 12,
  },
  menuBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.35)',
    flex: 1,
  },
  menuCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
    overflow: 'hidden',
    position: 'absolute',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    zIndex: 1000,
  },
  menuItem: {
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuItemText: {
    fontSize: 15,
    fontWeight: '600',
  },
  menuItemDanger: {
    fontSize: 15,
    fontWeight: '600',
  },
});
