import { useRouter } from 'expo-router';
import { ChevronLeft, Plus, Search, Users, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/hooks/use-theme';
import { ApiError } from '@/services/api/client';
import {
  addRecentSpace,
  createSpace,
  getRecentSpaces,
  joinSpace,
  listSpaces,
  subscribeSpaceDeletions,
  subscribeSpaceUpdates,
} from '@/services/api/spaces.api';
import {
  consumePendingSpacePickerCallback,
  setPendingSpacePickerCallback,
} from '@/services/spaces/space-picker-bus';
import type { SpaceItem, SpaceSummary } from '@/types/chat';

export default function SpacePickerScreen() {
  const theme = useTheme();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [recentSpaces, setRecentSpaces] = useState<SpaceSummary[]>([]);
  const [spaces, setSpaces] = useState<SpaceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joiningIds, setJoiningIds] = useState<Record<string, boolean>>({});
  const joiningIdsRef = useRef<Set<string>>(new Set());
  const requestSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    getRecentSpaces()
      .then((recent) => {
        if (active) setRecentSpaces(recent);
      })
      .catch(() => {});
    return () => {
      active = false;
      setPendingSpacePickerCallback(null);
    };
  }, []);

  useEffect(() => {
    const unsubUpdate = subscribeSpaceUpdates((updatedSpace) => {
      setSpaces((prev) =>
        prev.map((item) => (item.id === updatedSpace.id ? updatedSpace : item))
      );
    });
    const unsubDelete = subscribeSpaceDeletions((deletedId) => {
      setSpaces((prev) => prev.filter((item) => item.id !== deletedId));
      setRecentSpaces((prev) => prev.filter((item) => item.id !== deletedId));
    });
    return () => {
      unsubUpdate();
      unsubDelete();
    };
  }, []);

  const fetchSpaces = useCallback(async (searchText: string, targetPage = 1) => {
    const seq = targetPage === 1 ? ++requestSeqRef.current : requestSeqRef.current;
    if (targetPage === 1) {
      setLoading(true);
      setError(null);
    } else {
      setLoadingMore(true);
    }
    try {
      const res = await listSpaces({
        q: searchText.trim() || undefined,
        page: targetPage,
        limit: 20,
      });
      if (seq === requestSeqRef.current) {
        setSpaces((prev) => {
          if (targetPage === 1) {
            return res.items;
          }
          const seen = new Set(prev.map((item) => item.id));
          const uniqueNew = res.items.filter((item) => !seen.has(item.id));
          return [...prev, ...uniqueNew];
        });
        setPage(res.pagination.page);
        setHasMore(res.pagination.page < res.pagination.totalPages);
      }
    } catch (err) {
      if (seq === requestSeqRef.current && targetPage === 1) {
        setError(
          err instanceof Error ? err.message : 'Could not load Spaces.'
        );
      }
    } finally {
      if (seq === requestSeqRef.current) {
        if (targetPage === 1) {
          setLoading(false);
        } else {
          setLoadingMore(false);
        }
      }
    }
  }, []);

  const handleQueryChange = useCallback((nextQuery: string) => {
    setQuery(nextQuery);
    setCreateError(null);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchSpaces(query, 1);
    }, query.trim() ? 350 : 0);
    return () => clearTimeout(timer);
  }, [query, fetchSpaces]);

  const handleLoadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    void fetchSpaces(query, page + 1);
  }, [fetchSpaces, hasMore, loading, loadingMore, page, query]);

  const handleJoinSpace = useCallback(async (space: SpaceItem) => {
    if (space.isMember || joiningIdsRef.current.has(space.id)) return;
    joiningIdsRef.current.add(space.id);
    setJoiningIds((prev) => ({ ...prev, [space.id]: true }));
    try {
      const updated = await joinSpace(space.id);
      setSpaces((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'SPACE_JOIN_LIMIT_REACHED' ||
          err.code === 'SPACE_TOTAL_LIMIT_REACHED' ||
          err.code === 'SPACE_CREATE_LIMIT_REACHED')
      ) {
        Alert.alert('Space Limit Reached', err.message);
      } else {
        Alert.alert(
          'Could Not Join Space',
          err instanceof Error ? err.message : 'Please try again.'
        );
      }
    } finally {
      joiningIdsRef.current.delete(space.id);
      setJoiningIds((prev) => {
        if (!prev[space.id]) return prev;
        const next = { ...prev };
        delete next[space.id];
        return next;
      });
    }
  }, []);

  const handleSelectSpace = useCallback(
    async (space: SpaceSummary) => {
      await addRecentSpace(space);
      consumePendingSpacePickerCallback(space);
      router.back();
    },
    [router]
  );

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const exactMatch =
    trimmedQuery.length > 0
      ? spaces.find(
          (item) => item.name.trim().toLowerCase() === normalizedQuery
        ) ?? null
      : null;
  const showRecents = trimmedQuery.length === 0 && recentSpaces.length > 0;
  const showCreateOption =
    !loading &&
    trimmedQuery.length >= 2 &&
    trimmedQuery.length <= 60 &&
    !exactMatch;

  const handleCreateTopic = useCallback(async () => {
    if (creating || !trimmedQuery) return;

    if (exactMatch) {
      await handleSelectSpace({ id: exactMatch.id, name: exactMatch.name });
      return;
    }

    setCreating(true);
    setCreateError(null);
    try {
      const created = await createSpace({ name: trimmedQuery });
      await handleSelectSpace({ id: created.id, name: created.name });
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.status === 409 || err.code === 'SPACE_NAME_TAKEN')
      ) {
        try {
          const res = await listSpaces({ q: trimmedQuery, page: 1, limit: 30 });
          const existing = res.items.find(
            (item) => item.name.trim().toLowerCase() === normalizedQuery
          );
          if (existing) {
            await handleSelectSpace({ id: existing.id, name: existing.name });
            return;
          }
        } catch {
          // Fall through to showing error message.
        }
      }
      setCreateError(
        err instanceof Error ? err.message : 'Could not create Space.'
      );
    } finally {
      setCreating(false);
    }
  }, [creating, exactMatch, handleSelectSpace, normalizedQuery, trimmedQuery]);

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: theme.background }]}
      edges={['top', 'bottom']}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ChevronLeft size={24} color={theme.text} strokeWidth={2.2} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: theme.text }]}>
          Tag a Space
        </Text>
        <View style={styles.headerSpacer} />
      </View>

      <View style={styles.searchWrap}>
        <View
          style={[
            styles.searchBox,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <Search size={16} color={theme.textSecondary} strokeWidth={2} />
          <TextInput
            autoFocus
            value={query}
            onChangeText={handleQueryChange}
            placeholder="Search Spaces..."
            placeholderTextColor={theme.textSecondary}
            cursorColor={theme.primary}
            selectionColor={theme.primary}
            style={[styles.searchInput, { color: theme.text }]}
            returnKeyType="search"
          />
          {query.length > 0 ? (
            <Pressable
              accessibilityLabel="Clear search"
              hitSlop={8}
              onPress={() => handleQueryChange('')}
            >
              <X size={16} color={theme.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <FlatList
        data={spaces}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <>
            {showRecents ? (
              <View style={styles.sectionBlock}>
                <Text
                  style={[styles.sectionTitle, { color: theme.textSecondary }]}
                >
                  Recent
                </Text>
                {recentSpaces.map((recent) => (
                  <Pressable
                    key={recent.id}
                    onPress={() => void handleSelectSpace(recent)}
                    style={({ pressed }) => [
                      styles.row,
                      { borderBottomColor: theme.border },
                      pressed && styles.pressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.spaceIcon,
                        { backgroundColor: theme.backgroundElement },
                      ]}
                    >
                      <Users size={16} color={theme.primary} strokeWidth={2} />
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.spaceName, { color: theme.text }]}
                    >
                      {recent.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <Text
              style={[
                styles.sectionTitle,
                { color: theme.textSecondary },
                showRecents && styles.sectionTitleSpaced,
              ]}
            >
              {trimmedQuery ? 'Results' : 'Spaces'}
            </Text>
          </>
        }
        renderItem={({ item }) => {
          const isJoining = Boolean(joiningIds[item.id]);
          const isJoined = item.isMember;
          return (
            <Pressable
              onPress={() =>
                void handleSelectSpace({ id: item.id, name: item.name })
              }
              style={({ pressed }) => [
                styles.row,
                { borderBottomColor: theme.border },
                pressed && styles.pressed,
              ]}
            >
              <View
                style={[
                  styles.spaceIcon,
                  { backgroundColor: theme.backgroundElement },
                ]}
              >
                <Users size={16} color={theme.textSecondary} strokeWidth={2} />
              </View>
              <View style={styles.rowBody}>
                <Text
                  numberOfLines={1}
                  style={[styles.spaceName, { color: theme.text }]}
                >
                  {item.name}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.spaceMeta, { color: theme.textSecondary }]}
                >
                  {item.memberCount}{' '}
                  {item.memberCount === 1 ? 'member' : 'members'}
                  {item.description ? ` · ${item.description}` : ''}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  isJoined ? `Joined ${item.name}` : `Join ${item.name}`
                }
                disabled={isJoined || isJoining}
                onPress={(e) => {
                  e.stopPropagation();
                  void handleJoinSpace(item);
                }}
                style={({ pressed }) => [
                  styles.joinBtn,
                  isJoined
                    ? [
                        styles.joinedBtn,
                        {
                          backgroundColor: theme.backgroundElement,
                          borderColor: theme.border,
                        },
                      ]
                    : { backgroundColor: theme.primary },
                  (pressed || isJoining) && styles.pressed,
                ]}
              >
                {isJoining ? (
                  <ActivityIndicator size="small" color={theme.background} />
                ) : (
                  <Text
                    style={[
                      styles.joinBtnText,
                      {
                        color: isJoined
                          ? theme.textSecondary
                          : theme.background,
                      },
                    ]}
                  >
                    {isJoined ? 'Joined' : 'Join'}
                  </Text>
                )}
              </Pressable>
            </Pressable>
          );
        }}
        ListEmptyComponent={
          loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="small" color={theme.primary} />
            </View>
          ) : error ? (
            <View style={styles.centerBox}>
              <Text style={[styles.emptyText, { color: theme.error }]}>
                {error}
              </Text>
            </View>
          ) : (
            <View style={styles.centerBox}>
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                No Spaces found
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          showCreateOption || loadingMore ? (
            <View style={styles.footerWrap}>
              {loadingMore ? (
                <View style={styles.loadingMoreBox}>
                  <ActivityIndicator size="small" color={theme.primary} />
                </View>
              ) : null}
              {showCreateOption ? (
                <>
                  {createError ? (
                    <Text
                      style={[styles.createErrorText, { color: theme.error }]}
                    >
                      {createError}
                    </Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Tag new topic ${trimmedQuery}`}
                    disabled={creating}
                    onPress={() => void handleCreateTopic()}
                    style={({ pressed }) => [
                      styles.row,
                      { borderBottomColor: theme.border },
                      (pressed || creating) && styles.pressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.spaceIcon,
                        { backgroundColor: theme.backgroundElement },
                      ]}
                    >
                      {creating ? (
                        <ActivityIndicator size="small" color={theme.primary} />
                      ) : (
                        <Plus
                          size={16}
                          color={theme.primary}
                          strokeWidth={2.2}
                        />
                      )}
                    </View>
                    <View style={styles.rowBody}>
                      <Text
                        numberOfLines={1}
                        style={[styles.spaceName, { color: theme.primary }]}
                      >
                        {`+ Tag new topic "${trimmedQuery}"`}
                      </Text>
                    </View>
                  </Pressable>
                </>
              ) : null}
            </View>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  header: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  headerSpacer: {
    width: 32,
  },
  searchWrap: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  searchBox: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  listContent: {
    paddingBottom: 24,
    paddingHorizontal: 16,
  },
  sectionBlock: {
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  sectionTitleSpaced: {
    marginTop: 10,
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
  },
  spaceIcon: {
    alignItems: 'center',
    borderRadius: 18,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  spaceName: {
    fontSize: 15,
    fontWeight: '600',
  },
  spaceMeta: {
    fontSize: 12.5,
  },
  joinBtn: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    minWidth: 68,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  joinedBtn: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  joinBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  loadingMoreBox: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  centerBox: {
    alignItems: 'center',
    paddingVertical: 28,
  },
  emptyText: {
    fontSize: 14,
  },
  footerWrap: {
    marginTop: 4,
  },
  createErrorText: {
    fontSize: 13,
    paddingTop: 8,
  },
  pressed: {
    opacity: 0.7,
  },
});
