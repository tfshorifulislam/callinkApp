import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, Pencil, Settings, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { EditPostModal } from '@/components/home/EditPostModal';
import {
  SearchPostItem,
  SearchPostListModals,
} from '@/components/home/SearchPostItem';
import { StatusActionSheet } from '@/components/home/StatusActionSheet';
import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { FeedSkeleton } from '@/components/shared/SkeletonLayouts';
import { withAlpha } from '@/constants/theme';
import { usePostFriendships } from '@/hooks/use-post-friendships';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { ApiError } from '@/services/api/client';
import { hideFeedPost } from '@/services/api/feed.api';
import {
  setPendingCommentPost,
  subscribeCommentCountChange,
} from '@/services/api/post-comment-handoff';
import {
  deleteSpace,
  getCachedSpace,
  getSpaceById,
  joinSpace,
  leaveSpace,
  listSpacePosts,
  subscribeSpaceUpdates,
  updateSpaceDescription,
  updateSpaceName,
} from '@/services/api/spaces.api';
import type { SpaceItem, StatusItem } from '@/types/chat';

const SPACE_POSTS_PAGE_SIZE = 10;

export default function SpaceDetailScreen() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const isFocused = useIsFocused();
  const { session } = useAuth();
  const currentUser = session?.user;
  const currentUserId = currentUser?.id ?? '';
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const spaceId = (Array.isArray(params.id) ? params.id[0] : params.id) ?? '';

  const [space, setSpace] = useState<SpaceItem | null>(() =>
    spaceId ? getCachedSpace(spaceId) : null
  );
  const [spaceLoading, setSpaceLoading] = useState(!space);
  const [spaceError, setSpaceError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const [items, setItems] = useState<StatusItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [postsLoading, setPostsLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);

  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(null);
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [menuTarget, setMenuTarget] = useState<StatusItem | null>(null);
  const [editTarget, setEditTarget] = useState<StatusItem | null>(null);

  const [editDescriptionOpen, setEditDescriptionOpen] = useState(false);
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [savingDescription, setSavingDescription] = useState(false);
  const [descriptionError, setDescriptionError] = useState<string | null>(null);

  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);
  const [sheetTranslateY] = useState(() => new Animated.Value(320));

  const [editNameOpen, setEditNameOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deletingSpace, setDeletingSpace] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const isOwner = Boolean(
    space && currentUserId && space.creatorId === currentUserId
  );

  const authorIds = useMemo(() => items.map((p) => p.userId), [items]);
  const {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress,
    requestUnmutual,
  } = usePostFriendships({
    currentUserId,
    authorIds,
    isActive: isFocused,
  });

  const seqRef = useRef(0);
  const refreshOnFocusRef = useRef(false);

  useEffect(() => {
    return subscribeCommentCountChange((postId, commentCount) => {
      setItems((prev) =>
        prev.map((it) => (it.id === postId ? { ...it, commentCount } : it))
      );
    });
  }, []);

  useEffect(() => {
    if (!spaceId) return;
    return subscribeSpaceUpdates((updated) => {
      if (updated.id === spaceId) {
        setSpace(updated);
      }
    });
  }, [spaceId]);

  const loadSpaceAndPosts = useCallback(
    async (mode: 'initial' | 'refresh') => {
      if (!spaceId) {
        setSpaceLoading(false);
        setPostsLoading(false);
        return;
      }
      const seq = ++seqRef.current;
      if (mode === 'initial') {
        if (!getCachedSpace(spaceId)) setSpaceLoading(true);
        setPostsLoading(true);
      } else {
        setRefreshing(true);
      }
      setSpaceError(null);
      setPostsError(null);

      try {
        const [fetchedSpace, postsRes] = await Promise.all([
          getSpaceById(spaceId, { force: mode === 'refresh' }),
          listSpacePosts(spaceId, { page: 1, limit: SPACE_POSTS_PAGE_SIZE }),
        ]);
        if (seq !== seqRef.current) return;
        setSpace(fetchedSpace);
        setItems(postsRes.items);
        setPage(postsRes.pagination.page);
        setHasMore(
          postsRes.pagination.page < postsRes.pagination.totalPages
        );
      } catch (err) {
        if (seq !== seqRef.current) return;
        const msg =
          err instanceof Error ? err.message : 'Could not load Space.';
        if (!space) setSpaceError(msg);
        setPostsError(msg);
      } finally {
        if (seq === seqRef.current) {
          setSpaceLoading(false);
          setPostsLoading(false);
          setRefreshing(false);
        }
      }
    },
    [space, spaceId]
  );

  useEffect(() => {
    if (!spaceId) return;
    let active = true;
    const seq = ++seqRef.current;
    void Promise.all([
      getSpaceById(spaceId),
      listSpacePosts(spaceId, { page: 1, limit: SPACE_POSTS_PAGE_SIZE }),
    ])
      .then(([fetchedSpace, postsRes]) => {
        if (!active || seq !== seqRef.current) return;
        setSpace(fetchedSpace);
        setItems(postsRes.items);
        setPage(postsRes.pagination.page);
        setHasMore(postsRes.pagination.page < postsRes.pagination.totalPages);
        setSpaceError(null);
        setPostsError(null);
      })
      .catch((err) => {
        if (!active || seq !== seqRef.current) return;
        const msg =
          err instanceof Error ? err.message : 'Could not load Space.';
        setSpaceError(msg);
        setPostsError(msg);
      })
      .finally(() => {
        if (active && seq === seqRef.current) {
          setSpaceLoading(false);
          setPostsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [spaceId]);

  useFocusEffect(
    useCallback(() => {
      if (refreshOnFocusRef.current) {
        refreshOnFocusRef.current = false;
        void loadSpaceAndPosts('refresh');
      }
    }, [loadSpaceAndPosts])
  );

  const loadMorePosts = useCallback(async () => {
    if (!spaceId || loadingMore || !hasMore || postsLoading) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const res = await listSpacePosts(spaceId, {
        page: nextPage,
        limit: SPACE_POSTS_PAGE_SIZE,
      });
      setItems((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const uniqueNew = res.items.filter((p) => !existingIds.has(p.id));
        return [...prev, ...uniqueNew];
      });
      setPage(res.pagination.page);
      setHasMore(res.pagination.page < res.pagination.totalPages);
    } catch {
      // Keep existing loaded posts on pagination failure.
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, loadingMore, page, postsLoading, spaceId]);

  const performJoin = useCallback(async () => {
    if (!space || joining) return;
    setJoining(true);
    try {
      const updated = await joinSpace(space.id);
      setSpace(updated);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SPACE_JOIN_LIMIT_REACHED') {
        Alert.alert(
          'Space Limit Reached',
          'You can join up to 5 Spaces created by others (and create up to 5 of your own). Leave a Space before joining another.'
        );
      } else {
        Alert.alert(
          'Could Not Join Space',
          err instanceof Error ? err.message : 'Please try again.'
        );
      }
    } finally {
      setJoining(false);
    }
  }, [joining, space]);

  const performLeave = useCallback(async () => {
    if (!space || joining) return;
    setJoining(true);
    try {
      const updated = await leaveSpace(space.id);
      setSpace(updated);
    } catch (err) {
      Alert.alert(
        'Could Not Leave Space',
        err instanceof Error ? err.message : 'Please try again.'
      );
    } finally {
      setJoining(false);
    }
  }, [joining, space]);

  const handleToggleMembership = useCallback(() => {
    if (!space || joining) return;
    if (space.isMember) {
      Alert.alert(
        `Leave ${space.name}?`,
        'You can rejoin this Space anytime.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Leave',
            style: 'destructive',
            onPress: () => void performLeave(),
          },
        ]
      );
    } else {
      void performJoin();
    }
  }, [joining, performJoin, performLeave, space]);

  const handleOpenComposer = useCallback(() => {
    if (!space) return;
    refreshOnFocusRef.current = true;
    router.push({
      pathname: '/create-post',
      params: {
        spaceId: space.id,
        spaceName: space.name,
        returnToSpace: '1',
      },
    } as never);
  }, [router, space]);

  const handleUpdateItem = useCallback((updated: StatusItem) => {
    setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
  }, []);

  const handleOpenComments = useCallback(
    (post: StatusItem) => {
      setPendingCommentPost(post);
      router.push({
        pathname: '/post-comments',
        params: { postId: post.id },
      } as never);
    },
    [router]
  );

  const handleHideSpacePost = useCallback((post: StatusItem) => {
    setItems((prev) => {
      const idx = prev.findIndex((s) => s.id === post.id);
      if (idx === -1) return prev;
      const next = [...prev.slice(0, idx), ...prev.slice(idx + 1)];
      void hideFeedPost(post.id).catch(() => {
        setItems((current) =>
          current.some((s) => s.id === post.id)
            ? current
            : [...current.slice(0, idx), post, ...current.slice(idx)]
        );
      });
      return next;
    });
  }, []);

  const handlePostDeleted = useCallback((statusId: string) => {
    setItems((prev) => prev.filter((s) => s.id !== statusId));
  }, []);

  const handleUserBlocked = useCallback((blockedUserId: string) => {
    setItems((prev) => prev.filter((s) => s.userId !== blockedUserId));
  }, []);

  const handleOpenEditDescription = useCallback(() => {
    if (!space || !isOwner) return;
    setDescriptionDraft(space.description ?? '');
    setDescriptionError(null);
    setEditDescriptionOpen(true);
  }, [isOwner, space]);

  const handleSaveDescription = useCallback(async () => {
    if (!space || savingDescription) return;
    const trimmed = descriptionDraft.trim();
    if (trimmed.length > 300) {
      setDescriptionError('Description cannot exceed 300 characters.');
      return;
    }
    setSavingDescription(true);
    setDescriptionError(null);
    try {
      const updated = await updateSpaceDescription(space.id, trimmed);
      setSpace(updated);
      setEditDescriptionOpen(false);
    } catch (err) {
      setDescriptionError(
        err instanceof Error ? err.message : 'Could not update description.'
      );
    } finally {
      setSavingDescription(false);
    }
  }, [descriptionDraft, savingDescription, space]);

  const handleOpenDeleteModal = useCallback(() => {
    if (!space || !isOwner) return;
    setSettingsSheetOpen(false);
    setDeleteConfirmName('');
    setDeleteError(null);
    setDeleteModalOpen(true);
  }, [isOwner, space]);

  const handleOpenEditName = useCallback(() => {
    if (!space || !isOwner) return;
    setSettingsSheetOpen(false);
    setNameDraft(space.name);
    setNameError(null);
    setEditNameOpen(true);
  }, [isOwner, space]);

  const handleSaveName = useCallback(async () => {
    if (!space || savingName) return;
    const trimmed = nameDraft.trim();
    if (trimmed.length < 2 || trimmed.length > 60) {
      setNameError('Space name must be 2–60 characters.');
      return;
    }
    if (trimmed === space.name) {
      setEditNameOpen(false);
      return;
    }
    setSavingName(true);
    setNameError(null);
    try {
      const updated = await updateSpaceName(space.id, trimmed);
      setSpace(updated);
      setEditNameOpen(false);
    } catch (err) {
      setNameError(
        err instanceof Error ? err.message : 'Could not update Space name.'
      );
    } finally {
      setSavingName(false);
    }
  }, [nameDraft, savingName, space]);

  const closeSettingsSheet = useCallback(() => {
    Animated.timing(sheetTranslateY, {
      toValue: 320,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      setSettingsSheetOpen(false);
    });
  }, [sheetTranslateY]);

  useEffect(() => {
    if (!settingsSheetOpen) return;
    sheetTranslateY.setValue(320);
    Animated.spring(sheetTranslateY, {
      toValue: 0,
      useNativeDriver: true,
      damping: 26,
      stiffness: 280,
      mass: 0.9,
    }).start();
  }, [settingsSheetOpen, sheetTranslateY]);

  const sheetPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          gesture.dy > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_, gesture) => {
          if (gesture.dy > 0) {
            sheetTranslateY.setValue(gesture.dy);
          }
        },
        onPanResponderRelease: (_, gesture) => {
          if (gesture.dy > 60 || gesture.vy > 0.6) {
            closeSettingsSheet();
          } else {
            Animated.spring(sheetTranslateY, {
              toValue: 0,
              useNativeDriver: true,
              damping: 26,
              stiffness: 280,
            }).start();
          }
        },
      }),
    [closeSettingsSheet, sheetTranslateY]
  );

  const handleConfirmDeleteSpace = useCallback(async () => {
    if (!space || deletingSpace) return;
    if (deleteConfirmName.trim() !== space.name) {
      setDeleteError(`Type "${space.name}" to confirm deletion.`);
      return;
    }
    setDeletingSpace(true);
    setDeleteError(null);
    try {
      await deleteSpace(space.id);
      setDeleteModalOpen(false);
      router.back();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Could not delete Space.'
      );
    } finally {
      setDeletingSpace(false);
    }
  }, [deleteConfirmName, deletingSpace, router, space]);

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View style={styles.headerLeft}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => router.back()}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
          >
            <ChevronLeft size={24} color={theme.text} strokeWidth={2.2} />
          </Pressable>
          <Text
            numberOfLines={1}
            style={[styles.headerTitle, { color: theme.text }]}
          >
            {space?.name ?? 'Space'}
          </Text>
        </View>

        {space ? (
          <View style={styles.headerActions}>
            {isOwner ? (
              <Pressable
                accessibilityLabel="Space settings"
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => setSettingsSheetOpen(true)}
                style={({ pressed }) => [
                  styles.settingsIconBtn,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Settings size={17} color={theme.text} strokeWidth={2} />
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={space.isMember ? 'Joined' : 'Join'}
              disabled={joining}
              onPress={handleToggleMembership}
              style={({ pressed }) => [
                styles.joinBtn,
                space.isMember
                  ? {
                      backgroundColor: theme.backgroundElement,
                      borderColor: theme.border,
                      borderWidth: StyleSheet.hairlineWidth,
                    }
                  : {
                      backgroundColor: theme.primary,
                    },
                pressed && styles.pressed,
              ]}
            >
              {joining ? (
                <ActivityIndicator
                  size="small"
                  color={space.isMember ? theme.text : theme.primaryForeground}
                />
              ) : (
                <Text
                  style={[
                    styles.joinBtnText,
                    {
                      color: space.isMember
                        ? theme.text
                        : theme.primaryForeground,
                    },
                  ]}
                >
                  {space.isMember ? 'Joined' : 'Join'}
                </Text>
              )}
            </Pressable>
          </View>
        ) : null}
      </View>

      {spaceLoading ? (
        <FeedSkeleton count={4} />
      ) : spaceError && !space ? (
        <View style={styles.centerBox}>
          <Text style={[styles.errorText, { color: theme.error }]}>
            {spaceError}
          </Text>
          <Pressable
            onPress={() => void loadSpaceAndPosts('initial')}
            style={[styles.retryBtn, { borderColor: theme.border }]}
          >
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadSpaceAndPosts('refresh')}
              tintColor={theme.primary}
            />
          }
          onEndReached={() => void loadMorePosts()}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={
            space ? (
              <View>
                <View
                  style={[styles.infoBox, { borderBottomColor: theme.border }]}
                >
                  <Text
                    style={[
                      styles.memberCount,
                      { color: theme.textSecondary },
                    ]}
                  >
                    {space.memberCount}{' '}
                    {space.memberCount === 1 ? 'member' : 'members'}
                  </Text>
                  {space.description || isOwner ? (
                    <View style={styles.descriptionRow}>
                      <Text
                        style={[
                          styles.description,
                          {
                            color: space.description
                              ? theme.text
                              : theme.textSecondary,
                          },
                        ]}
                      >
                        {space.description || 'Add a Space description...'}
                      </Text>
                      {isOwner ? (
                        <Pressable
                          accessibilityLabel="Edit description"
                          accessibilityRole="button"
                          hitSlop={10}
                          onPress={handleOpenEditDescription}
                          style={({ pressed }) => [
                            styles.editDescBtn,
                            { backgroundColor: theme.backgroundElement },
                            pressed && styles.pressed,
                          ]}
                        >
                          <Pencil
                            size={13}
                            color={theme.textSecondary}
                            strokeWidth={2}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Post in ${space.name}`}
                  onPress={handleOpenComposer}
                  style={({ pressed }) => [
                    styles.composerPrompt,
                    { borderBottomColor: theme.border },
                    pressed && styles.pressed,
                  ]}
                >
                  <AvatarBadge
                    uri={currentUser?.avatarUrl ?? null}
                    name={currentUser?.name ?? 'You'}
                    size={34}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.composerPromptText,
                      { color: theme.textSecondary },
                    ]}
                  >
                    Post in {space.name}...
                  </Text>
                </Pressable>
              </View>
            ) : undefined
          }
          renderItem={({ item }) => (
            <SearchPostItem
              item={item}
              currentUserId={currentUserId}
              onUpdateItem={handleUpdateItem}
              onOpenComments={handleOpenComments}
              onOpenMedia={setMediaViewerItem}
              onShare={setShareTarget}
              onOpenMenu={setMenuTarget}
              onHidePost={handleHideSpacePost}
            />
          )}
          ListEmptyComponent={
            postsLoading ? (
              <FeedSkeleton count={3} />
            ) : postsError ? (
              <View style={styles.centerBox}>
                <Text style={[styles.errorText, { color: theme.error }]}>
                  {postsError}
                </Text>
                <Pressable
                  onPress={() => void loadSpaceAndPosts('refresh')}
                  style={[styles.retryBtn, { borderColor: theme.border }]}
                >
                  <Text style={[styles.retryText, { color: theme.text }]}>
                    Retry
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.centerBox}>
                <Text
                  style={[styles.emptyTitle, { color: theme.text }]}
                >
                  No posts yet
                </Text>
                <Text
                  style={[
                    styles.emptySub,
                    { color: theme.textSecondary },
                  ]}
                >
                  Be the first to post in {space?.name ?? 'this Space'}.
                </Text>
              </View>
            )
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={theme.primary} />
              </View>
            ) : undefined
          }
        />
      )}

      <SearchPostListModals
        mediaViewerItem={mediaViewerItem}
        onCloseMediaViewer={() => setMediaViewerItem(null)}
        shareTarget={shareTarget}
        onCloseShare={() => setShareTarget(null)}
      />

      {menuTarget ? (
        <StatusActionSheet
          target={menuTarget}
          currentUserId={currentUserId}
          friendshipStatus={friendshipByUser[menuTarget.userId]?.status}
          friendshipActing={friendshipActingIds.has(menuTarget.userId)}
          onClose={() => setMenuTarget(null)}
          onEditPost={setEditTarget}
          onHidePost={handleHideSpacePost}
          onPostDeleted={handlePostDeleted}
          onUserBlocked={handleUserBlocked}
          onUnmutual={(authorId, authorName) =>
            requestUnmutual(authorId, authorName)
          }
          onMutualAction={handleFriendshipPress}
        />
      ) : null}

      {editTarget ? (
        <EditPostModal
          visible
          post={editTarget}
          currentUserId={currentUserId}
          onClose={() => setEditTarget(null)}
          onSaved={(updated) => {
            setItems((prev) =>
              prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s))
            );
          }}
        />
      ) : null}

      <Modal
        visible={editDescriptionOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (!savingDescription) setEditDescriptionOpen(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { backgroundColor: theme.backdrop }]}
        >
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              Edit Space Description
            </Text>
            <TextInput
              value={descriptionDraft}
              onChangeText={(text) => {
                setDescriptionDraft(text);
                if (descriptionError) setDescriptionError(null);
              }}
              placeholder="Describe what this Space is about (optional)"
              placeholderTextColor={theme.textSecondary}
              cursorColor={theme.primary}
              selectionColor={theme.primary}
              multiline
              maxLength={300}
              autoFocus
              style={[
                styles.modalTextArea,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            <Text style={[styles.charCount, { color: theme.textSecondary }]}>
              {descriptionDraft.trim().length}/300
            </Text>
            {descriptionError ? (
              <Text style={[styles.modalError, { color: theme.error }]}>
                {descriptionError}
              </Text>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                disabled={savingDescription}
                onPress={() => setEditDescriptionOpen(false)}
                style={({ pressed }) => [
                  styles.modalBtn,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.modalBtnText, { color: theme.text }]}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={savingDescription}
                onPress={() => void handleSaveDescription()}
                style={({ pressed }) => [
                  styles.modalBtn,
                  { backgroundColor: theme.primary },
                  pressed && styles.pressed,
                ]}
              >
                {savingDescription ? (
                  <ActivityIndicator
                    size="small"
                    color={theme.primaryForeground}
                  />
                ) : (
                  <Text
                    style={[
                      styles.modalBtnText,
                      { color: theme.primaryForeground },
                    ]}
                  >
                    Save
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={settingsSheetOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={closeSettingsSheet}
      >
        <View style={[styles.sheetBackdrop, { backgroundColor: theme.backdrop }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeSettingsSheet}
            accessibilityRole="button"
            accessibilityLabel="Close Space settings"
          />
          <Animated.View
            {...sheetPanResponder.panHandlers}
            style={[
              styles.bottomSheet,
              {
                backgroundColor: theme.card,
                borderColor: theme.border,
                paddingBottom: Math.max(insets.bottom, 18),
                transform: [{ translateY: sheetTranslateY }],
              },
            ]}
          >
            <View style={styles.sheetHandleWrap}>
              <View
                style={[styles.sheetHandle, { backgroundColor: theme.border }]}
              />
            </View>
            <View
              style={[
                styles.sheetGroup,
                { backgroundColor: theme.backgroundElement },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                onPress={handleOpenEditName}
                style={({ pressed }) => [
                  styles.sheetRow,
                  { borderBottomColor: theme.sheetSeparator, borderBottomWidth: StyleSheet.hairlineWidth },
                  pressed && styles.pressed,
                ]}
              >
                <Pencil size={18} color={theme.text} strokeWidth={2} />
                <Text style={[styles.sheetRowText, { color: theme.text }]}>
                  Edit Space Name
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={handleOpenDeleteModal}
                style={({ pressed }) => [
                  styles.sheetRow,
                  pressed && styles.pressed,
                ]}
              >
                <Trash2 size={18} color={theme.error} strokeWidth={2} />
                <Text style={[styles.sheetRowText, { color: theme.error }]}>
                  Delete Space
                </Text>
              </Pressable>
            </View>
          </Animated.View>
        </View>
      </Modal>

      <Modal
        visible={editNameOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (!savingName) setEditNameOpen(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { backgroundColor: theme.backdrop }]}
        >
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              Edit Space Name
            </Text>
            <TextInput
              value={nameDraft}
              onChangeText={(text) => {
                setNameDraft(text);
                if (nameError) setNameError(null);
              }}
              placeholder="Space name"
              placeholderTextColor={theme.textSecondary}
              cursorColor={theme.primary}
              selectionColor={theme.primary}
              maxLength={60}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => void handleSaveName()}
              style={[
                styles.modalInput,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            <Text style={[styles.charCount, { color: theme.textSecondary }]}>
              {nameDraft.trim().length}/60
            </Text>
            {nameError ? (
              <Text style={[styles.modalError, { color: theme.error }]}>
                {nameError}
              </Text>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                disabled={savingName}
                onPress={() => setEditNameOpen(false)}
                style={({ pressed }) => [
                  styles.modalBtn,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.modalBtnText, { color: theme.text }]}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={savingName || nameDraft.trim().length < 2}
                onPress={() => void handleSaveName()}
                style={({ pressed }) => [
                  styles.modalBtn,
                  {
                    backgroundColor:
                      nameDraft.trim().length >= 2
                        ? theme.primary
                        : withAlpha(theme.primary, 0.35),
                  },
                  pressed && styles.pressed,
                ]}
              >
                {savingName ? (
                  <ActivityIndicator
                    size="small"
                    color={theme.primaryForeground}
                  />
                ) : (
                  <Text
                    style={[
                      styles.modalBtnText,
                      { color: theme.primaryForeground },
                    ]}
                  >
                    Save
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={deleteModalOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (!deletingSpace) setDeleteModalOpen(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { backgroundColor: theme.backdrop }]}
        >
          <View
            style={[
              styles.modalCard,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: theme.error }]}>
              Delete Space
            </Text>
            <Text style={[styles.modalSub, { color: theme.textSecondary }]}>
              This will permanently remove{' '}
              <Text style={{ color: theme.text, fontWeight: '700' }}>
                {space?.name}
              </Text>
              . Existing posts will remain on users&apos; feeds. Type the Space
              name below to confirm:
            </Text>
            <TextInput
              value={deleteConfirmName}
              onChangeText={(text) => {
                setDeleteConfirmName(text);
                if (deleteError) setDeleteError(null);
              }}
              placeholder={space?.name ?? 'Space name'}
              placeholderTextColor={theme.textSecondary}
              cursorColor={theme.error}
              selectionColor={theme.error}
              autoFocus
              style={[
                styles.modalInput,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            {deleteError ? (
              <Text style={[styles.modalError, { color: theme.error }]}>
                {deleteError}
              </Text>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                disabled={deletingSpace}
                onPress={() => setDeleteModalOpen(false)}
                style={({ pressed }) => [
                  styles.modalBtn,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    borderWidth: StyleSheet.hairlineWidth,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.modalBtnText, { color: theme.text }]}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={
                  deletingSpace ||
                  !space ||
                  deleteConfirmName.trim() !== space.name
                }
                onPress={() => void handleConfirmDeleteSpace()}
                style={({ pressed }) => [
                  styles.modalBtn,
                  {
                    backgroundColor:
                      space && deleteConfirmName.trim() === space.name
                        ? theme.dangerSolid
                        : withAlpha(theme.dangerSolid, 0.35),
                  },
                  pressed && styles.pressed,
                ]}
              >
                {deletingSpace ? (
                  <ActivityIndicator
                    size="small"
                    color={theme.onPrimaryStrong}
                  />
                ) : (
                  <Text
                    style={[
                      styles.modalBtnText,
                      { color: theme.onPrimaryStrong },
                    ]}
                  >
                    Delete Space
                  </Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  headerLeft: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    minWidth: 0,
  },
  headerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  settingsIconBtn: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    flexShrink: 1,
    fontSize: 18,
    fontWeight: '700',
  },
  joinBtn: {
    alignItems: 'center',
    borderRadius: 999,
    height: 32,
    justifyContent: 'center',
    minWidth: 78,
    paddingHorizontal: 16,
  },
  joinBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  infoBox: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  memberCount: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  descriptionRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
  },
  description: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  editDescBtn: {
    alignItems: 'center',
    borderRadius: 999,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
  composerPrompt: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  composerPromptText: {
    flex: 1,
    fontSize: 14.5,
  },
  centerBox: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 24,
    paddingVertical: 40,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  emptySub: {
    fontSize: 13.5,
    textAlign: 'center',
  },
  errorText: {
    fontSize: 14,
    textAlign: 'center',
  },
  retryBtn: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 4,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  retryText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  footerLoader: {
    paddingVertical: 16,
  },
  pressed: {
    opacity: 0.72,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  modalCard: {
    borderRadius: 18,
    borderWidth: 1,
    gap: 10,
    padding: 18,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  modalSub: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  modalTextArea: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 14.5,
    minHeight: 92,
    padding: 12,
    textAlignVertical: 'top',
  },
  modalInput: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 14.5,
    height: 44,
    paddingHorizontal: 12,
  },
  charCount: {
    alignSelf: 'flex-end',
    fontSize: 11.5,
  },
  modalError: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  modalBtn: {
    alignItems: 'center',
    borderRadius: 10,
    height: 40,
    justifyContent: 'center',
    minWidth: 92,
    paddingHorizontal: 14,
  },
  modalBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingBottom: 12,
    paddingTop: 4,
  },
  sheetHandle: {
    borderRadius: 999,
    height: 4,
    width: 38,
  },
  sheetGroup: {
    borderRadius: 16,
    overflow: 'hidden',
  },
  sheetRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    minHeight: 50,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  sheetRowText: {
    fontSize: 15.5,
    fontWeight: '600',
  },
});
