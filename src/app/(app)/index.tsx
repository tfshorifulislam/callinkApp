import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { Plus } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import { FeedPanel } from "@/components/feed/FeedPanel";
import { ContactsPanel } from "@/components/home/ContactsPanel";
import { ConversationMenuModal } from "@/components/home/ConversationMenuModal";
import { FullScreenCallBanner } from "@/components/home/FullScreenCallBanner";
import { HomeConversationsPane } from "@/components/home/HomeConversationsPane";
import { NewChatModal } from "@/components/home/NewChatModal";
import { NewGroupModal } from "@/components/home/NewGroupModal";
import { ProfilePanel } from "@/components/home/ProfilePanel";
import { SpaceOnboardingModal } from "@/components/home/SpaceOnboardingModal";
import { StatusMediaViewer } from "@/components/home/StatusMediaViewer";
import { StatusUserSearchModal } from "@/components/home/StatusUserSearchModal";
import {
  BottomNavBar,
  type HomeBottomTab,
} from "@/components/shared/navigation/BottomNavBar";
import { OfflineScreen } from "@/components/shared/OfflineScreen";
import { useHomeConversations } from "@/hooks/use-home-conversations";
import {
  useHorizontalSwipe,
  type HorizontalSwipeInfo,
} from "@/hooks/use-horizontal-swipe";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import { createConversation } from "@/services/api/conversations.api";
import {
  getMemoryCachedProfile,
  getPostEditQuotaVersion,
  getProfileCacheVersion,
  saveCachedProfile,
  setPostEditQuota,
  subscribeProfileUpdates,
} from "@/services/cache/offline-cache";
import { initProfilePostCountFromProfile } from "@/services/cache/profile-post-count";
import { shouldShowFullScreenOffline } from "@/services/network/offline-routing";
import {
  isSpaceOnboardingCompletedInMemory,
  isSpaceOnboardingCompletedLocally,
  markSpaceOnboardingCompletedLocally,
} from "@/services/spaces/space-onboarding";
import {
  useGetMyProfileQuery,
  useGetPublicUserQuery as useGetPublicUserRTKQuery,
} from "@/store/api/baseApi";
import type {
  Chat,
  PublicUser,
  StatusAuthor,
  StatusItem,
  UserProfile,
} from "@/types/chat";

/** Logical main-page order for horizontal swipe navigation. */
const MAIN_PAGE_ORDER = ["status", "search", "chat", "profile"] as const;
type MainPageKey = (typeof MAIN_PAGE_ORDER)[number];

/** Another user's profile being viewed in the home shell (post author tap). */
type ViewingUser = {
  id: string;
  username: string;
  name: string;
  avatarUrl: string | null;
  isVerified?: boolean;
};

const firstParam = (v: string | string[] | undefined) =>
  Array.isArray(v) ? v[0] : v;

export default function HomeScreen() {
  const { session, updateSessionUser } = useAuth();
  const theme = useTheme();
  const [isScreenFocused, setIsScreenFocused] = useState(true);
  const insets = useSafeAreaInsets();
  const currentUserId = session?.user.id ?? "";

  const [activeTab, setActiveTab] = useState<HomeBottomTab>("status");
  const [searchOpen, setSearchOpen] = useState(false);
  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(
    null,
  );
  const [profile, setProfile] = useState<UserProfile | null>(() =>
    currentUserId ? getMemoryCachedProfile(currentUserId) : null,
  );
  const [viewingUser, setViewingUser] = useState<ViewingUser | null>(null);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [menuChat, setMenuChat] = useState<Chat | null>(null);
  const [statusRefreshKey, setStatusRefreshKey] = useState(0);
  const [statusReselectKey, setStatusReselectKey] = useState(0);
  const [showExitToast, setShowExitToast] = useState(false);
  const [spaceOnboardingOpen, setSpaceOnboardingOpen] = useState(false);

  const backendOnboardingDone = session?.user.spaceOnboardingCompleted;

  useEffect(() => {
    if (!currentUserId) return;
    if (backendOnboardingDone === true) {
      void markSpaceOnboardingCompletedLocally(currentUserId);
      return;
    }
    if (backendOnboardingDone !== false) return;
    if (isSpaceOnboardingCompletedInMemory(currentUserId)) return;

    let active = true;
    void isSpaceOnboardingCompletedLocally(currentUserId).then((done) => {
      if (active && !done) {
        setSpaceOnboardingOpen(true);
      }
    });
    return () => {
      active = false;
    };
  }, [backendOnboardingDone, currentUserId]);

  const {
    chats,
    activeChats,
    pinnedChats,
    unreadTotal,
    loadingChats,
    refreshingChats,
    chatsError,
    socketOnline,
    isOffline,
    loadHomeData,
    markConversationReadLocal,
    upsertConversationLocal,
  } = useHomeConversations(currentUserId);

  // RTK Query: own profile & viewed user's public profile
  const {
    data: myProfileData,
    isLoading: myProfileLoading,
    isFetching: myProfileFetching,
  } = useGetMyProfileQuery(undefined, {
    skip: !currentUserId,
  });
  const {
    data: publicUserData,
    isLoading: publicUserLoading,
    isFetching: publicUserFetching,
    isError: publicUserIsError,
    refetch: refetchPublicUser,
  } = useGetPublicUserRTKQuery(viewingUser?.username ?? "", {
    skip: !viewingUser?.username,
  });

  const isViewedUserBlocked = useMemo(() => {
    if (!viewingUser) return false;
    if (publicUserIsError) return true;
    return chats.some(
      (c) =>
        c.type === "private" &&
        c.participant?.id === viewingUser.id &&
        (c.relationshipStatus === "blocked" ||
          c.requestStatus === "rejected" ||
          Boolean(c.blockedBy)),
    );
  }, [chats, publicUserIsError, viewingUser]);

  // Route param consumption (notifications/mutual/create-post/search redirects)
  const {
    homeTab,
    homeTabAt,
    openComposerAt,
    statusRefreshAt,
    viewUserId,
    viewUsername,
    viewName,
    viewAvatarUrl,
    viewUserAt,
    focusStatusId,
    focusStatusAt,
    focusCommentId,
  } = useLocalSearchParams<{
    homeTab?: string | string[];
    homeTabAt?: string | string[];
    openComposerAt?: string | string[];
    statusRefreshAt?: string | string[];
    viewUserId?: string | string[];
    viewUsername?: string | string[];
    viewName?: string | string[];
    viewAvatarUrl?: string | string[];
    viewUserAt?: string | string[];
    focusStatusId?: string | string[];
    focusStatusAt?: string | string[];
    focusCommentId?: string | string[];
  }>();

  const [prevHomeNav, setPrevHomeNav] = useState<{
    at: string | null;
    composerAt: string | null;
  }>({ at: null, composerAt: null });
  const homeTabAtValue = firstParam(homeTabAt);
  if (homeTabAtValue && homeTabAtValue !== prevHomeNav.at) {
    setPrevHomeNav((prev) => ({ ...prev, at: homeTabAtValue }));
    const tabParam = firstParam(homeTab);
    if (tabParam === "profile") {
      setViewingUser(null);
      setActiveTab("profile");
    } else if (
      tabParam === "status" ||
      tabParam === "search" ||
      tabParam === "chat" ||
      tabParam === "contacts"
    ) {
      setViewingUser(null);
      setActiveTab(tabParam);
    }
  }

  const openComposerAtValue = firstParam(openComposerAt);
  if (openComposerAtValue && openComposerAtValue !== prevHomeNav.composerAt) {
    setPrevHomeNav((prev) => ({ ...prev, composerAt: openComposerAtValue }));
    setViewingUser(null);
    setActiveTab("status");
    queueMicrotask(() => router.push("/create-post" as never));
  }

  const [prevStatusRefreshAt, setPrevStatusRefreshAt] = useState<string | null>(
    null,
  );
  const statusRefreshAtValue = firstParam(statusRefreshAt);
  if (statusRefreshAtValue && statusRefreshAtValue !== prevStatusRefreshAt) {
    setPrevStatusRefreshAt(statusRefreshAtValue);
    setStatusRefreshKey((k) => k + 1);
  }

  const [prevViewUserAt, setPrevViewUserAt] = useState<string | null>(null);
  const viewUserAtValue = firstParam(viewUserAt);
  if (viewUserAtValue && viewUserAtValue !== prevViewUserAt) {
    setPrevViewUserAt(viewUserAtValue);
    const id = firstParam(viewUserId);
    if (id === currentUserId) {
      setViewingUser(null);
      setActiveTab("profile");
    } else if (id) {
      setViewingUser({
        id,
        username: firstParam(viewUsername) ?? "",
        name: firstParam(viewName) ?? "",
        avatarUrl: firstParam(viewAvatarUrl) || null,
      });
    }
  }

  const [prevFocusStatusAt, setPrevFocusStatusAt] = useState<string | null>(
    null,
  );
  const [focusStatus, setFocusStatus] = useState<{
    id: string;
    nonce: string;
    commentId?: string;
  } | null>(null);
  const focusStatusAtValue = firstParam(focusStatusAt);
  if (focusStatusAtValue && focusStatusAtValue !== prevFocusStatusAt) {
    setPrevFocusStatusAt(focusStatusAtValue);
    const fid = firstParam(focusStatusId);
    if (fid) {
      setFocusStatus({
        id: fid,
        nonce: focusStatusAtValue,
        commentId: firstParam(focusCommentId) ?? undefined,
      });
    }
  }

  const viewingUserRef = useRef<ViewingUser | null>(null);
  const activeTabRef = useRef<HomeBottomTab>("status");
  const anyModalOpenRef = useRef(false);
  const currentUserIdRef = useRef(currentUserId);
  const exitToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    viewingUserRef.current = viewingUser;
  }, [viewingUser]);

  useEffect(() => {
    anyModalOpenRef.current = newChatOpen || newGroupOpen || menuChat !== null;
  }, [menuChat, newChatOpen, newGroupOpen]);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
    if (!currentUserId) return;
    return subscribeProfileUpdates(currentUserId, setProfile);
  }, [currentUserId]);

  useEffect(() => {
    if (!myProfileData || !currentUserId) return;
    initProfilePostCountFromProfile(currentUserId, myProfileData);
    const profileVersionAtStart = getProfileCacheVersion(currentUserId);
    const quotaVersionAtStart = getPostEditQuotaVersion(currentUserId);

    if (myProfileData.postEditQuota) {
      setPostEditQuota(currentUserId, myProfileData.postEditQuota, {
        authoritative: false,
        expectedVersion: quotaVersionAtStart,
      });
    }
    if (getProfileCacheVersion(currentUserId) === profileVersionAtStart) {
      void saveCachedProfile(currentUserId, myProfileData, {
        authoritative: false,
      });
      setTimeout(() => setProfile(myProfileData), 0);
    }
  }, [myProfileData, currentUserId]);

  const disarmExitToast = useCallback(() => {
    if (exitToastTimerRef.current) {
      clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = null;
    }
    setShowExitToast(false);
  }, []);

  const handleSelectTab = useCallback(
    (tab: HomeBottomTab) => {
      const isAlreadyOnStatus =
        tab === "status" &&
        isScreenFocused &&
        !viewingUser &&
        activeTab === "status";
      setViewingUser(null);
      if (tab === "search") {
        router.push("/status-search" as never);
        return;
      }
      if (tab === "reels") {
        router.push("/reels" as never);
        return;
      }
      if (tab !== "status") disarmExitToast();
      if (isAlreadyOnStatus) {
        setStatusReselectKey((k) => k + 1);
        return;
      }
      setActiveTab(tab);
    },
    [activeTab, disarmExitToast, isScreenFocused, viewingUser],
  );

  const feedOwnsHorizontalSwipe =
    !viewingUser && activeTab === "status" && mediaViewerItem === null;

  const handleMainPageSwipe = useCallback(
    (info: HorizontalSwipeInfo) => {
      if (feedOwnsHorizontalSwipe) return;
      const current: MainPageKey = viewingUser
        ? "profile"
        : activeTab === "contacts"
          ? "chat"
          : (activeTab as MainPageKey);
      const idx = MAIN_PAGE_ORDER.indexOf(current);
      const targetIdx = info.direction === "left" ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= MAIN_PAGE_ORDER.length) return;
      handleSelectTab(MAIN_PAGE_ORDER[targetIdx]);
    },
    [feedOwnsHorizontalSwipe, viewingUser, activeTab, handleSelectTab],
  );
  const mainPageSwipeHandlers = useHorizontalSwipe(handleMainPageSwipe, {
    enabled: !feedOwnsHorizontalSwipe,
  });
  const mainPaneSwipeHandlers = feedOwnsHorizontalSwipe
    ? {}
    : mainPageSwipeHandlers;

  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      return () => {
        setIsScreenFocused(false);
      };
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      if (currentUserIdRef.current) {
        const cachedProfile = getMemoryCachedProfile(currentUserIdRef.current);
        if (cachedProfile) {
          setProfile((prev) => (prev === cachedProfile ? prev : cachedProfile));
        }
      }
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (anyModalOpenRef.current) return false;
        if (viewingUserRef.current) {
          setViewingUser(null);
          return true;
        }
        if (
          activeTabRef.current === "search" ||
          activeTabRef.current === "chat" ||
          activeTabRef.current === "contacts" ||
          activeTabRef.current === "profile"
        ) {
          if (exitToastTimerRef.current) {
            clearTimeout(exitToastTimerRef.current);
            exitToastTimerRef.current = null;
          }
          setShowExitToast(false);
          activeTabRef.current = "status";
          setActiveTab("status");
          return true;
        }
        if (activeTabRef.current !== "status") return false;
        if (exitToastTimerRef.current) {
          clearTimeout(exitToastTimerRef.current);
          exitToastTimerRef.current = null;
          setShowExitToast(false);
          return false;
        }
        setShowExitToast(true);
        exitToastTimerRef.current = setTimeout(() => {
          exitToastTimerRef.current = null;
          setShowExitToast(false);
        }, 2000);
        return true;
      });
      return () => {
        sub.remove();
        if (exitToastTimerRef.current) {
          clearTimeout(exitToastTimerRef.current);
          exitToastTimerRef.current = null;
        }
        setShowExitToast(false);
      };
    }, []),
  );

  const openViewedProfile = useCallback(
    (author: StatusAuthor | undefined) => {
      if (!author?.id) return;
      if (author.id === currentUserId) {
        setViewingUser(null);
        setActiveTab("profile");
        return;
      }
      setViewingUser({
        id: author.id,
        username: author.username ?? "",
        name: author.name ?? "",
        avatarUrl: author.avatarUrl ?? null,
        isVerified: author.isVerified,
      });
    },
    [currentUserId],
  );

  const handleOpenMedia = useCallback((item: StatusItem) => {
    setMediaViewerItem(item);
  }, []);

  const handleOpenUserPosts = useCallback((users: PublicUser[]) => {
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
  }, []);

  const openChatById = useCallback(
    (conversationId: string) => {
      markConversationReadLocal(conversationId);
      router.push(`/(app)/chat/${conversationId}` as never);
    },
    [markConversationReadLocal],
  );

  const handleOpenUserChat = useCallback(
    async (user: PublicUser | { id: string }) => {
      try {
        const { conversation } = await createConversation({
          participantId: user.id,
        });
        setNewChatOpen(false);
        upsertConversationLocal(conversation);
        openChatById(conversation.id);
      } catch (err) {
        Alert.alert(
          "Could not open chat",
          err instanceof Error ? err.message : "Please try again.",
        );
      }
    },
    [openChatById, upsertConversationLocal],
  );

  const openSettings = useCallback(() => {
    router.push("/settings" as never);
  }, []);
  const handleConversationPress = useCallback(
    (chat: Chat) => openChatById(chat.id),
    [openChatById],
  );
  const handleConversationMenu = useCallback((chat: Chat) => {
    setMenuChat(chat);
  }, []);
  const handleNavPost = useCallback(() => {
    setViewingUser(null);
    router.push("/create-post" as never);
  }, []);
  const handleRefreshChats = useCallback(() => {
    void loadHomeData(true);
  }, [loadHomeData]);
  const handleRetryChats = useCallback(() => {
    void loadHomeData();
  }, [loadHomeData]);
  const handleOpenContacts = useCallback(() => {
    setActiveTab("contacts");
  }, []);
  const handleNewChat = useCallback(() => {
    setNewChatOpen(true);
  }, []);
  const handleNewGroup = useCallback(() => {
    setNewGroupOpen(true);
  }, []);

  const activeOwnProfile =
    profile && profile.id === currentUserId
      ? profile
      : currentUserId
        ? getMemoryCachedProfile(currentUserId)
        : null;
  const displayName =
    activeOwnProfile?.name || session?.user.name || "beeSky User";
  const displayAvatar =
    activeOwnProfile?.avatarUrl ?? session?.user.avatarUrl ?? null;
  const viewedProfile = useMemo(
    () => (viewingUser ? (publicUserData ?? null) : null),
    [publicUserData, viewingUser],
  );

  useEffect(() => {
    if (!publicUserData?.id) return;
    initProfilePostCountFromProfile(publicUserData.id, publicUserData);
  }, [publicUserData]);

  useEffect(() => {
    if (!viewingUser?.username) return;
    if (!isViewedUserBlocked && publicUserIsError) {
      void refetchPublicUser();
    }
  }, [
    isViewedUserBlocked,
    publicUserIsError,
    refetchPublicUser,
    viewingUser?.username,
  ]);

  // Keep-mounted tab panes so switches preserve scroll/state cleanly
  const [visitedState, setVisitedState] = useState<{
    tab: string;
    visited: ReadonlySet<string>;
  }>({ tab: "status", visited: new Set(["status"]) });
  if (visitedState.tab !== activeTab) {
    const next = new Set(visitedState.visited);
    next.add(activeTab);
    setVisitedState({ tab: activeTab, visited: next });
  }
  const visitedTabs = new Set(visitedState.visited);
  visitedTabs.add(activeTab);
  const showFullScreenOffline = shouldShowFullScreenOffline({
    isOffline,
    pathname: "/",
    activeTab,
    hasViewingUser: Boolean(viewingUser),
  });

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.background }]}
      edges={["top", "bottom"]}
    >
      <FullScreenCallBanner currentUserId={currentUserId} />

      <View
        style={[styles.mainPane, { backgroundColor: theme.background }]}
        {...mainPaneSwipeHandlers}
      >
        {viewingUser ? (
          <ProfilePanel
            key={viewingUser.id}
            currentUserId={currentUserId}
            viewedUserId={viewingUser.id}
            isOwnProfile={false}
            name={
              isViewedUserBlocked
                ? ""
                : (viewedProfile?.name ?? viewingUser.name)
            }
            username={
              isViewedUserBlocked
                ? ""
                : (viewedProfile?.username ?? viewingUser.username)
            }
            avatarUrl={
              isViewedUserBlocked
                ? null
                : (viewedProfile?.avatarUrl ?? viewingUser.avatarUrl)
            }
            bio={isViewedUserBlocked ? "" : viewedProfile?.bio}
            followersCount={
              isViewedUserBlocked ? undefined : viewedProfile?.followersCount
            }
            followingCount={
              isViewedUserBlocked ? undefined : viewedProfile?.followingCount
            }
            isVerified={
              isViewedUserBlocked
                ? false
                : (viewedProfile?.isVerified ?? viewingUser.isVerified)
            }
            chats={chats}
            isOffline={isOffline}
            isPaneActive={isScreenFocused}
            isProfileLoading={Boolean(
              !isViewedUserBlocked &&
              !viewedProfile &&
              viewingUser.username &&
              (publicUserLoading || publicUserFetching),
            )}
            isProfileUnavailable={isViewedUserBlocked}
            refreshKey={statusRefreshKey}
            onOpenAuthorProfile={openViewedProfile}
          />
        ) : null}

        {visitedTabs.has("status") ? (
          <View
            style={[
              styles.flex,
              !viewingUser && activeTab === "status"
                ? styles.paneVisible
                : styles.paneHidden,
            ]}
          >
            <FeedPanel
              currentUserId={currentUserId}
              chats={chats}
              refreshKey={statusRefreshKey}
              reselectKey={statusReselectKey}
              isOffline={isOffline}
              focusStatus={focusStatus}
              isPaneActive={
                isScreenFocused &&
                !viewingUser &&
                activeTab === "status" &&
                mediaViewerItem === null
              }
              onOpenAuthorProfile={openViewedProfile}
              onOpenMedia={handleOpenMedia}
              onOpenComposer={handleNavPost}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Create post"
              onPress={handleNavPost}
              style={({ pressed }) => [
                styles.floatingPostButton,
                {
                  backgroundColor: theme.primary,
                  bottom: 16,
                  shadowColor: theme.shadow,
                },
                pressed && styles.floatingPostButtonPressed,
              ]}
            >
              <Plus
                size={26}
                color={theme.primaryForeground}
                strokeWidth={2.4}
              />
            </Pressable>
          </View>
        ) : null}

        {visitedTabs.has("chat") ? (
          <View
            style={[
              styles.flex,
              !viewingUser && activeTab === "chat"
                ? styles.paneVisible
                : styles.paneHidden,
            ]}
          >
            <HomeConversationsPane
              activeChats={activeChats}
              pinnedChats={pinnedChats}
              loadingChats={loadingChats}
              refreshingChats={refreshingChats}
              chatsError={chatsError}
              isOffline={isOffline}
              unreadTotal={unreadTotal}
              onRefresh={handleRefreshChats}
              onRetryLoad={handleRetryChats}
              onOpenContacts={handleOpenContacts}
              onNewChat={handleNewChat}
              onNewGroup={handleNewGroup}
              onConversationPress={handleConversationPress}
              onOpenChatById={openChatById}
              onConversationMenu={handleConversationMenu}
            />
          </View>
        ) : null}

        {!viewingUser && activeTab === "contacts" ? (
          <View style={[styles.flex, styles.paneVisible]}>
            <ContactsPanel onSelectUser={handleOpenUserChat} />
          </View>
        ) : null}

        {!viewingUser && activeTab === "profile" ? (
          <View style={[styles.flex, styles.paneVisible]}>
            <ProfilePanel
              currentUserId={currentUserId}
              viewedUserId={currentUserId}
              isOwnProfile
              name={displayName}
              username={activeOwnProfile?.username ?? ""}
              avatarUrl={displayAvatar}
              bio={activeOwnProfile?.bio}
              followersCount={activeOwnProfile?.followersCount}
              followingCount={activeOwnProfile?.followingCount}
              isVerified={activeOwnProfile?.isVerified}
              chats={chats}
              isOffline={isOffline}
              isPaneActive={
                isScreenFocused && !viewingUser && activeTab === "profile"
              }
              isProfileLoading={Boolean(
                !activeOwnProfile && (myProfileLoading || myProfileFetching),
              )}
              refreshKey={statusRefreshKey}
              onEditProfile={openSettings}
              onOpenAuthorProfile={openViewedProfile}
            />
          </View>
        ) : null}

        {showFullScreenOffline ? (
          <View style={[StyleSheet.absoluteFill, styles.offlineOverlay]}>
            <OfflineScreen />
          </View>
        ) : null}
      </View>

      <BottomNavBar
        activeTab={viewingUser ? "profile" : activeTab}
        unreadTotal={unreadTotal}
        avatarUrl={displayAvatar}
        name={displayName}
        online={socketOnline}
        visible
        onSelectTab={handleSelectTab}
      />

      {showExitToast ? (
        <View
          pointerEvents="none"
          style={[styles.exitToastWrap, { bottom: insets.bottom + 80 }]}
        >
          <View
            style={[
              styles.exitToast,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.exitToastText, { color: theme.text }]}>
              Tap again to exit
            </Text>
          </View>
        </View>
      ) : null}

      <ConversationMenuModal
        chat={menuChat}
        onClose={() => setMenuChat(null)}
        onRefreshConversations={handleRefreshChats}
        onMarkedRead={markConversationReadLocal}
      />

      <NewChatModal
        visible={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onSelectUser={handleOpenUserChat}
        onSwitchToNewGroup={() => setNewGroupOpen(true)}
      />

      <NewGroupModal
        visible={newGroupOpen}
        onClose={() => setNewGroupOpen(false)}
        onCreated={(group) => {
          setNewGroupOpen(false);
          upsertConversationLocal(group);
          openChatById(group.id);
        }}
      />

      <StatusUserSearchModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenPosts={handleOpenUserPosts}
      />

      <StatusMediaViewer
        visible={mediaViewerItem !== null}
        item={mediaViewerItem as StatusItem}
        onClose={() => setMediaViewerItem(null)}
      />

      <SpaceOnboardingModal
        visible={spaceOnboardingOpen && backendOnboardingDone === false}
        userId={currentUserId}
        onCompleted={() => {
          setSpaceOnboardingOpen(false);
          updateSessionUser({ spaceOnboardingCompleted: true });
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  mainPane: { flex: 1, minWidth: 0 },
  flex: { flex: 1 },
  paneVisible: { display: "flex" },
  paneHidden: { display: "none" },
  offlineOverlay: { zIndex: 100 },
  exitToastWrap: {
    alignItems: "center",
    left: 0,
    position: "absolute",
    right: 0,
  },
  exitToast: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  exitToastText: { fontSize: 13, fontWeight: "600" },
  floatingPostButton: {
    alignItems: "center",
    borderRadius: 28,
    elevation: 5,
    height: 54,
    justifyContent: "center",
    position: "absolute",
    right: 16,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    width: 54,
    zIndex: 20,
  },
  floatingPostButtonPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.96 }],
  },
});
