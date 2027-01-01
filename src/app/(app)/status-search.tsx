import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Hash, Search, Users, X } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Keyboard,
    Platform,
    Pressable,
    StyleSheet,
    Text,
    TextInput,
    View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import {
    SearchPostItem,
    SearchPostListModals,
} from "@/components/home/SearchPostItem";
import { FeedPanel } from "@/components/feed/FeedPanel";
import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { SearchSkeleton } from "@/components/shared/SkeletonLayouts";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import { ApiError } from "@/services/api/client";
import {
    SEARCH_PAGE_LIMIT,
    searchAll,
    type SearchHashtagItem,
    type SearchPersonItem,
    type SearchTabType,
} from "@/services/api/search.api";
import {
    joinSpace,
    leaveSpace,
    listSpaces,
    subscribeSpaceDeletions,
    subscribeSpaceUpdates,
} from "@/services/api/spaces.api";
import {
    setPendingCommentPost,
    subscribeCommentCountChange,
} from "@/services/api/post-comment-handoff";
import type { SpaceItem, StatusItem } from "@/types/chat";

type GlobalSearchTab = SearchTabType | "spaces";

const SEARCH_TABS: { key: GlobalSearchTab; label: string }[] = [
  { key: "top", label: "Top" },
  { key: "people", label: "People" },
  { key: "spaces", label: "Spaces" },
  { key: "posts", label: "Posts" },
  { key: "hashtags", label: "Hashtags" },
];

type UnifiedRow =
  | { kind: "section"; key: string; title: string }
  | { kind: "person"; key: string; person: SearchPersonItem }
  | { kind: "space"; key: string; space: SpaceItem }
  | { kind: "hashtag"; key: string; hashtag: SearchHashtagItem }
  | { kind: "post"; key: string; post: StatusItem };

export default function StatusSearchScreen() {
  const theme = useTheme();
  const router = useRouter();
  const isFocused = useIsFocused();
  const { session } = useAuth();
  const currentUserId = session?.user.id ?? "";
  const params = useLocalSearchParams<{
    userIds?: string | string[];
    label?: string | string[];
    initialQuery?: string | string[];
  }>();

  const userIds = useMemo(() => {
    const raw = Array.isArray(params.userIds)
      ? params.userIds[0]
      : params.userIds;
    if (!raw) return [];
    return raw
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id.length > 0 && id !== "undefined" && id !== "null");
  }, [params.userIds]);

  const labelParam = Array.isArray(params.label)
    ? params.label[0]
    : params.label;

  const [inputValue, setInputValue] = useState(() => {
    const init = Array.isArray(params.initialQuery)
      ? params.initialQuery[0]
      : params.initialQuery;
    return init ?? "";
  });
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [activeTab, setActiveTab] = useState<GlobalSearchTab>("top");

  const [people, setPeople] = useState<SearchPersonItem[]>([]);
  const [spaces, setSpaces] = useState<SpaceItem[]>([]);
  const [posts, setPosts] = useState<StatusItem[]>([]);
  const [hashtags, setHashtags] = useState<SearchHashtagItem[]>([]);
  const [joiningSpaceId, setJoiningSpaceId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(
    null,
  );
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);

  const seqRef = useRef(0);

  useEffect(() => {
    return subscribeCommentCountChange((postId, commentCount) => {
      setPosts((prev) =>
        prev.map((p) => (p.id === postId ? { ...p, commentCount } : p)),
      );
    });
  }, []);

  useEffect(() => {
    const unsubUpdate = subscribeSpaceUpdates((updated) => {
      setSpaces((prev) =>
        prev.map((sp) => (sp.id === updated.id ? updated : sp)),
      );
    });
    const unsubDelete = subscribeSpaceDeletions((deletedId) => {
      setSpaces((prev) => prev.filter((sp) => sp.id !== deletedId));
    });
    return () => {
      unsubUpdate();
      unsubDelete();
    };
  }, []);

  const executeSearch = useCallback(
    async (
      queryText: string,
      tab: GlobalSearchTab,
      targetPage: number,
      mode: "new" | "more",
    ) => {
      const cleaned = queryText.trim();
      if (!cleaned) return;
      const seq = ++seqRef.current;

      if (mode === "new") {
        setLoading(true);
        setError(null);
      } else {
        setLoadingMore(true);
      }

      try {
        if (tab === "spaces") {
          const spacesRes = await listSpaces({
            q: cleaned,
            page: targetPage,
            limit: SEARCH_PAGE_LIMIT,
          });
          if (seq !== seqRef.current) return;
          if (mode === "more") {
            setSpaces((prev) => {
              const seen = new Set(prev.map((s) => s.id));
              return [
                ...prev,
                ...spacesRes.items.filter((s) => !seen.has(s.id)),
              ];
            });
          } else {
            setSpaces(spacesRes.items);
            setPeople([]);
            setPosts([]);
            setHashtags([]);
          }
          setPage(spacesRes.pagination.page);
          setHasMore(
            spacesRes.pagination.page < spacesRes.pagination.totalPages,
          );
          setSearched(true);
          return;
        }

        const [res, topSpacesRes] = await Promise.all([
          searchAll({
            q: cleaned,
            type: tab,
            page: targetPage,
            limit: SEARCH_PAGE_LIMIT,
          }),
          tab === "top" && mode === "new"
            ? listSpaces({ q: cleaned, page: 1, limit: 5 }).catch(() => ({
                items: [] as SpaceItem[],
              }))
            : Promise.resolve(null),
        ]);
        if (seq !== seqRef.current) return;

        if (mode === "more") {
          if (tab === "people") {
            setPeople((prev) => [...prev, ...res.people]);
          } else if (tab === "hashtags") {
            setHashtags((prev) => [...prev, ...res.hashtags]);
          } else {
            setPosts((prev) => [...prev, ...res.posts]);
          }
        } else {
          setPeople(res.people);
          setPosts(res.posts);
          setHashtags(res.hashtags);
          setSpaces(topSpacesRes ? topSpacesRes.items : []);
        }
        setPage(res.pagination.page);
        setHasMore(res.pagination.hasMore);
        setSearched(true);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : "Search failed.");
        setSearched(true);
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [],
  );

  // Triggered ONLY on Enter / explicit search button submit (no search while typing).
  const handleSubmitSearch = useCallback(() => {
    const cleaned = inputValue.trim();
    if (!cleaned) return;
    Keyboard.dismiss();
    setSubmittedQuery(cleaned);
    void executeSearch(cleaned, activeTab, 1, "new");
  }, [activeTab, executeSearch, inputValue]);

  const handleTabPress = useCallback(
    (tab: GlobalSearchTab) => {
      if (tab === activeTab) return;
      setActiveTab(tab);
      const q = submittedQuery || inputValue.trim();
      if (q && searched) {
        setSubmittedQuery(q);
        void executeSearch(q, tab, 1, "new");
      }
    },
    [activeTab, executeSearch, inputValue, searched, submittedQuery],
  );

  const handleToggleSpaceMembership = useCallback(
    async (space: SpaceItem) => {
      if (joiningSpaceId) return;
      if (space.isMember) {
        Alert.alert(
          `Leave ${space.name}?`,
          "You can rejoin this Space anytime.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Leave",
              style: "destructive",
              onPress: () => {
                setJoiningSpaceId(space.id);
                void leaveSpace(space.id)
                  .catch((err) => {
                    Alert.alert(
                      "Could Not Leave Space",
                      err instanceof Error ? err.message : "Please try again.",
                    );
                  })
                  .finally(() => setJoiningSpaceId(null));
              },
            },
          ],
        );
        return;
      }

      setJoiningSpaceId(space.id);
      try {
        await joinSpace(space.id);
      } catch (err) {
        if (err instanceof ApiError && err.code === "SPACE_JOIN_LIMIT_REACHED") {
          Alert.alert(
            "Space Limit Reached",
            "You can join a maximum of 5 Spaces. Leave a Space before joining another.",
          );
        } else {
          Alert.alert(
            "Could Not Join Space",
            err instanceof Error ? err.message : "Please try again.",
          );
        }
      } finally {
        setJoiningSpaceId(null);
      }
    },
    [joiningSpaceId],
  );

  const handleOpenPerson = useCallback(
    (person: SearchPersonItem) => {
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: person.id,
          viewUsername: person.username ?? "",
          viewName: person.name ?? "",
          viewAvatarUrl: person.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [router],
  );

  const handleOpenHashtag = useCallback(
    (tag: string) => {
      router.push({
        pathname: "/hashtag",
        params: { tag },
      } as never);
    },
    [router],
  );

  const handleUpdatePost = useCallback((updated: StatusItem) => {
    setPosts((prev) => prev.map((it) => (it.id === updated.id ? updated : it)));
  }, []);

  const rows: UnifiedRow[] = useMemo(() => {
    const list: UnifiedRow[] = [];
    if (activeTab === "people") {
      for (const person of people) {
        list.push({ kind: "person", key: `p-${person.id}`, person });
      }
      return list;
    }
    if (activeTab === "spaces") {
      for (const space of spaces) {
        list.push({ kind: "space", key: `sp-${space.id}`, space });
      }
      return list;
    }
    if (activeTab === "hashtags") {
      for (const hashtag of hashtags) {
        list.push({ kind: "hashtag", key: `h-${hashtag.id}`, hashtag });
      }
      return list;
    }
    if (activeTab === "posts") {
      for (const post of posts) {
        list.push({ kind: "post", key: `s-${post.id}`, post });
      }
      return list;
    }

    // "top" tab
    if (people.length > 0) {
      list.push({ kind: "section", key: "sec-people", title: "People" });
      for (const person of people) {
        list.push({ kind: "person", key: `top-p-${person.id}`, person });
      }
    }
    if (spaces.length > 0) {
      list.push({ kind: "section", key: "sec-spaces", title: "Spaces" });
      for (const space of spaces) {
        list.push({ kind: "space", key: `top-sp-${space.id}`, space });
      }
    }
    if (hashtags.length > 0) {
      list.push({ kind: "section", key: "sec-hashtags", title: "Hashtags" });
      for (const hashtag of hashtags) {
        list.push({ kind: "hashtag", key: `top-h-${hashtag.id}`, hashtag });
      }
    }
    if (posts.length > 0) {
      list.push({ kind: "section", key: "sec-posts", title: "Posts" });
      for (const post of posts) {
        list.push({ kind: "post", key: `top-s-${post.id}`, post });
      }
    }
    return list;
  }, [activeTab, hashtags, people, posts, spaces]);

  // Preserve legacy author-filter mode when opened with `userIds`.
  if (userIds.length > 0) {
    const title =
      labelParam && labelParam.length > 0
        ? labelParam
        : userIds.length === 1
          ? "User posts"
          : `Posts from ${userIds.length} users`;

    return (
      <SafeAreaView
        edges={["top", "bottom"]}
        style={[styles.screen, { backgroundColor: theme.background }]}
      >
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Pressable
            accessibilityLabel="Back"
            accessibilityRole="button"
            hitSlop={10}
            onPress={() => router.back()}
            style={({ pressed }) => [
              styles.backButton,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
              pressed && { opacity: 0.7 },
            ]}
          >
            <SymbolView
              name={{
                ios: "chevron.left",
                android: "arrow_back",
                web: "arrow_back",
              }}
              size={18}
              tintColor={theme.text}
            />
          </Pressable>
          <View style={styles.headerText}>
            <Text
              numberOfLines={1}
              style={[styles.title, { color: theme.text }]}
            >
              {title}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.subtitle, { color: theme.textSecondary }]}
            >
              {userIds.length === 1
                ? "Posts from this user"
                : `Posts from ${userIds.length} users`}
            </Text>
          </View>
        </View>
        <FeedPanel
          currentUserId={currentUserId}
          chats={[]}
          authorFilterUserIds={userIds}
          hideFeedHeader
          isPaneActive={isFocused}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={[styles.searchHeader, { borderBottomColor: theme.border }]}>
        <Pressable
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => router.back()}
          style={({ pressed }) => [
            styles.backButton,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
            pressed && { opacity: 0.7 },
          ]}
        >
          <SymbolView
            name={{
              ios: "chevron.left",
              android: "arrow_back",
              web: "arrow_back",
            }}
            size={18}
            tintColor={theme.text}
          />
        </Pressable>

        <View
          style={[
            styles.searchInputWrap,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <Search size={16} color={theme.textSecondary} />
          <TextInput
            value={inputValue}
            onChangeText={setInputValue}
            placeholder="Search people, posts, #hashtags..."
            placeholderTextColor={theme.textSecondary}
            returnKeyType="search"
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={handleSubmitSearch}
            style={[styles.searchInput, { color: theme.text }]}
          />
          {inputValue.length > 0 ? (
            <Pressable
              hitSlop={8}
              onPress={() => {
                seqRef.current += 1;
                setInputValue("");
                setSubmittedQuery("");
                setPeople([]);
                setPosts([]);
                setHashtags([]);
                setSearched(false);
                setError(null);
              }}
            >
              <X size={16} color={theme.textSecondary} />
            </Pressable>
          ) : null}
        </View>

        <Pressable
          onPress={handleSubmitSearch}
          disabled={!inputValue.trim() || loading}
          style={[
            styles.submitBtn,
            {
              backgroundColor: theme.primary,
              opacity: !inputValue.trim() || loading ? 0.45 : 1,
            },
          ]}
        >
          <Text
            style={[styles.submitBtnText, { color: theme.primaryForeground }]}
          >
            Search
          </Text>
        </Pressable>
      </View>

      <View style={[styles.tabsRow, { borderBottomColor: theme.border }]}>
        {SEARCH_TABS.map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => handleTabPress(tab.key)}
              style={styles.tabBtn}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                style={[
                  styles.tabLabel,
                  {
                    color: selected ? theme.text : theme.textSecondary,
                    fontWeight: selected ? "700" : "600",
                  },
                ]}
              >
                {tab.label}
              </Text>
              {selected ? (
                <View
                  style={[
                    styles.tabIndicator,
                    { backgroundColor: theme.text },
                  ]}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {loading ? (
        <SearchSkeleton />
      ) : error && rows.length === 0 ? (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            {error}
          </Text>
          <Pressable
            onPress={handleSubmitSearch}
            style={[styles.retryBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={[styles.retryText, { color: theme.primaryForeground }]}>
              Retry
            </Text>
          </Pressable>
        </View>
      ) : !searched ? (
        <View style={styles.centered}>
          <Search size={32} color={theme.textSecondary} />
          <Text
            style={[styles.emptyTitle, { color: theme.text, marginTop: 12 }]}
          >
            Search beeSky
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            Type a name, @username, keyword, or #hashtag and press Search.
          </Text>
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.key}
          initialNumToRender={8}
          windowSize={7}
          maxToRenderPerBatch={6}
          removeClippedSubviews={Platform.OS === "android"}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => {
            if (item.kind === "section") {
              return (
                <View
                  style={[
                    styles.sectionHeader,
                    { borderBottomColor: theme.border },
                  ]}
                >
                  <Text style={[styles.sectionTitle, { color: theme.text }]}>
                    {item.title}
                  </Text>
                </View>
              );
            }
            if (item.kind === "person") {
              const p = item.person;
              return (
                <Pressable
                  onPress={() => handleOpenPerson(p)}
                  style={[
                    styles.personRow,
                    { borderBottomColor: theme.border },
                  ]}
                >
                  <AvatarBadge uri={p.avatarUrl} name={p.name} size={44} />
                  <View style={styles.personMeta}>
                    <View style={styles.personNameRow}>
                      <Text
                        numberOfLines={1}
                        style={[styles.personName, { color: theme.text }]}
                      >
                        {p.name}
                      </Text>
                      {p.isVerified ? <VerifiedSeal size={15} /> : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.personUsername,
                        { color: theme.textSecondary },
                      ]}
                    >
                      @{p.username}
                    </Text>
                  </View>
                </Pressable>
              );
            }
            if (item.kind === "space") {
              const sp = item.space;
              const isJoining = joiningSpaceId === sp.id;
              return (
                <Pressable
                  onPress={() => router.push(`/space/${sp.id}` as never)}
                  style={[
                    styles.spaceRow,
                    { borderBottomColor: theme.border },
                  ]}
                >
                  <View
                    style={[
                      styles.hashtagIconWrap,
                      { backgroundColor: theme.backgroundElement },
                    ]}
                  >
                    <Users size={18} color={theme.primary} strokeWidth={2} />
                  </View>
                  <View style={styles.personMeta}>
                    <Text
                      numberOfLines={1}
                      style={[styles.personName, { color: theme.text }]}
                    >
                      {sp.name}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.personUsername,
                        { color: theme.textSecondary },
                      ]}
                    >
                      {sp.memberCount}{" "}
                      {sp.memberCount === 1 ? "member" : "members"}
                      {sp.description ? ` · ${sp.description}` : ""}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={sp.isMember ? "Joined" : "Join"}
                    disabled={Boolean(joiningSpaceId)}
                    hitSlop={6}
                    onPress={(e) => {
                      e.stopPropagation();
                      void handleToggleSpaceMembership(sp);
                    }}
                    style={({ pressed }) => [
                      styles.spaceJoinBtn,
                      sp.isMember
                        ? {
                            backgroundColor: theme.backgroundElement,
                            borderColor: theme.border,
                            borderWidth: StyleSheet.hairlineWidth,
                          }
                        : {
                            backgroundColor: theme.primary,
                          },
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    {isJoining ? (
                      <ActivityIndicator
                        size="small"
                        color={
                          sp.isMember ? theme.text : theme.primaryForeground
                        }
                      />
                    ) : (
                      <Text
                        style={[
                          styles.spaceJoinBtnText,
                          {
                            color: sp.isMember
                              ? theme.text
                              : theme.primaryForeground,
                          },
                        ]}
                      >
                        {sp.isMember ? "Joined" : "Join"}
                      </Text>
                    )}
                  </Pressable>
                </Pressable>
              );
            }
            if (item.kind === "hashtag") {
              const h = item.hashtag;
              return (
                <Pressable
                  onPress={() => handleOpenHashtag(h.name)}
                  style={[
                    styles.hashtagRow,
                    { borderBottomColor: theme.border },
                  ]}
                >
                  <View
                    style={[
                      styles.hashtagIconWrap,
                      { backgroundColor: theme.backgroundElement },
                    ]}
                  >
                    <Hash size={18} color={theme.primary} />
                  </View>
                  <View style={styles.personMeta}>
                    <Text
                      numberOfLines={1}
                      style={[styles.personName, { color: theme.text }]}
                    >
                      #{h.name}
                    </Text>
                    <Text
                      style={[
                        styles.personUsername,
                        { color: theme.textSecondary },
                      ]}
                    >
                      {h.postCount} {h.postCount === 1 ? "post" : "posts"}
                    </Text>
                  </View>
                </Pressable>
              );
            }
            return (
              <SearchPostItem
                item={item.post}
                currentUserId={currentUserId}
                onUpdateItem={handleUpdatePost}
                onOpenComments={(target) => {
                  setPendingCommentPost(target);
                  router.push({
                    pathname: "/post-comments",
                    params: {
                      postId: target.id,
                      postAuthorId: target.userId,
                      initialCommentCount: String(target.commentCount ?? 0),
                    },
                  } as never);
                }}
                onOpenMedia={setMediaViewerItem}
                onShare={setShareTarget}
              />
            );
          }}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading && submittedQuery) {
              void executeSearch(submittedQuery, activeTab, page + 1, "more");
            }
          }}
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator color={theme.primary} />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.centered}>
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                No results for &quot;{submittedQuery}&quot;
              </Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Try another keyword, username, or #hashtag.
              </Text>
            </View>
          }
          contentContainerStyle={
            rows.length === 0 ? styles.emptyContainer : undefined
          }
        />
      )}

      <SearchPostListModals
        mediaViewerItem={mediaViewerItem}
        onCloseMediaViewer={() => setMediaViewerItem(null)}
        shareTarget={shareTarget}
        onCloseShare={() => setShareTarget(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  searchHeader: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  backButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  headerText: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, fontWeight: "800" },
  subtitle: { fontSize: 12, marginTop: 2 },
  searchInputWrap: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flex: 1,
    flexDirection: "row",
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 6,
  },
  submitBtn: {
    alignItems: "center",
    borderRadius: 999,
    height: 36,
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  submitBtnText: {
    fontSize: 13,
    fontWeight: "700",
  },
  tabsRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    paddingHorizontal: 8,
    width: "100%",
  },
  tabBtn: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minWidth: 0,
    paddingHorizontal: 2,
    paddingVertical: 11,
    position: "relative",
  },
  tabLabel: {
    fontSize: 13,
    textAlign: "center",
  },
  tabIndicator: {
    borderRadius: 999,
    bottom: 0,
    height: 2,
    position: "absolute",
    width: "72%",
  },
  sectionHeader: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "800",
  },
  personRow: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  personMeta: { flex: 1, minWidth: 0 },
  personNameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  personName: { fontSize: 15, fontWeight: "700", flexShrink: 1 },
  personUsername: { fontSize: 13, marginTop: 2 },
  hashtagRow: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  spaceRow: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  spaceJoinBtn: {
    alignItems: "center",
    borderRadius: 999,
    height: 30,
    justifyContent: "center",
    minWidth: 72,
    paddingHorizontal: 14,
  },
  spaceJoinBtnText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  hashtagIconWrap: {
    alignItems: "center",
    borderRadius: 20,
    height: 40,
    justifyContent: "center",
    width: 40,
  },
  centered: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    padding: 32,
  },
  emptyContainer: { flexGrow: 1 },
  emptyTitle: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  emptySub: { fontSize: 13, marginTop: 6, textAlign: "center" },
  retryBtn: {
    borderRadius: 999,
    marginTop: 14,
    paddingHorizontal: 20,
    paddingVertical: 9,
  },
  retryText: { fontSize: 14, fontWeight: "700" },
  footerLoader: { paddingVertical: 16, alignItems: "center" },
});
