import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import {
  BottomNavBar,
  type HomeBottomTab,
} from "@/components/shared/navigation/BottomNavBar";
import {
  useNavBarActions,
  useNavBarScrollHandler,
} from "@/components/shared/navigation/NavBarVisibility";
import { ContactsPanel } from "@/components/home/ContactsPanel";
import { ConversationRow } from "@/components/home/ConversationRow";
import { FavoritesPanel } from "@/components/home/FavoritesPanel";
import { NewChatModal } from "@/components/home/NewChatModal";
import { NewGroupModal } from "@/components/home/NewGroupModal";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import { ProfilePanel } from "@/components/home/ProfilePanel";
import { StatusComposerModal } from "@/components/home/StatusComposerModal";
import { StatusMediaViewer } from "@/components/home/StatusMediaViewer";
import { StatusPanel } from "@/components/home/StatusPanel";
import { StatusUserSearchModal } from "@/components/home/StatusUserSearchModal";
import { Brand } from "@/constants/brand";
import {
  useHorizontalSwipe,
  type HorizontalSwipeInfo,
} from "@/hooks/use-horizontal-swipe";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import {
  archiveConversation,
  createConversation,
  deleteConversation,
  deleteGroup,
  leaveGroup,
  listConversations,
  muteConversation,
  pinConversation,
} from "@/services/api/conversations.api";
import { markConversationRead } from "@/services/api/messages.api";
import { getMyProfile, getPublicUser } from "@/services/api/users.api";
import {
  getMemoryCachedProfile,
  getPostEditQuotaVersion,
  getProfileCacheVersion,
  isNetworkError,
  saveCachedProfile,
  setPostEditQuota,
  subscribeProfileUpdates,
} from "@/services/cache/offline-cache";
import {
  getActivePushConversationId,
  syncAppBadgeCount,
} from "@/services/notifications/push-notifications";
import {
  canUseFullScreenIntent,
  openFullScreenIntentSettings,
} from "@/services/calls/native-call-service";
import { connectMobileSocket, SOCKET_EVENTS } from "@/services/socket";
import type {
  Chat,
  Message,
  PublicUser,
  StatusAuthor,
  StatusItem,
  UserProfile,
} from "@/types/chat";

type DmFilter = "all" | "unread" | "groups" | "favorites";

/** Logical main-page order for horizontal swipe navigation. The center
 * Post button is an action, not a page, so Mutual sits between Chat and
 * Profile. */
const MAIN_PAGE_ORDER = ["status", "search", "chat", "profile"] as const;
type MainPageKey = (typeof MAIN_PAGE_ORDER)[number];
const IS_ANDROID_14_PLUS =
  Platform.OS === "android" &&
  typeof Platform.Version === "number" &&
  Platform.Version >= 34;

/** Another user's profile being viewed in the home shell (post author tap). */
type ViewingUser = {
  id: string;
  username: string;
  name: string;
  avatarUrl: string | null;
  isVerified?: boolean;
};

const chatListKeyExtractor = (item: Chat) => item.id;

export default function HomeScreen() {
  const { session } = useAuth();
  const theme = useTheme();
  const currentUserId = session?.user.id ?? "";

  const [activeTab, setActiveTab] = useState<HomeBottomTab>("status");
  const [dmFilter, setDmFilter] = useState<DmFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  // Full-screen media viewer (image with zoom/pan or video with playback
  // controls) opened by tapping media in a post card.
  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(null);

  // Cache reads removed — home data loads fresh from the API on mount and
  // via socket reconnect. The OfflineBanner indicates connectivity.
  const [chats, setChats] = useState<Chat[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [refreshingChats, setRefreshingChats] = useState(false);
  const [chatsError, setChatsError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(() =>
    currentUserId ? getMemoryCachedProfile(currentUserId) : null
  );
  // Another user's profile shown in place of the active tab pane (bottom
  // bar stays visible). Kept fully separate from `profile` above so
  // viewing someone else never overwrites the viewer's own profile data.
  const [viewingUser, setViewingUser] = useState<ViewingUser | null>(null);
  const viewingUserRef = useRef<ViewingUser | null>(null);
  const [viewedProfileState, setViewedProfileState] = useState<{
    id: string;
    profile: PublicUser | null;
  }>({ id: "", profile: null });
  const [socketOnline, setSocketOnline] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [menuChat, setMenuChat] = useState<Chat | null>(null);
  const [writePostOpen, setWritePostOpen] = useState(false);
  const [statusRefreshKey, setStatusRefreshKey] = useState(0);
  const [fullScreenCallAllowed, setFullScreenCallAllowed] = useState(true);
  const [fullScreenPromptDismissed, setFullScreenPromptDismissed] =
    useState(false);

  useEffect(() => {
    if (!IS_ANDROID_14_PLUS || !currentUserId) return;
    let active = true;
    const syncFsiStatus = () => {
      void canUseFullScreenIntent()
        .then((allowed) => {
          if (active) setFullScreenCallAllowed(allowed);
        })
        .catch(() => {});
    };
    syncFsiStatus();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") syncFsiStatus();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [currentUserId]);

  const seenMessageIdsRef = useRef<Set<string>>(new Set());

  // --- Android hardware back -------------------------------------------------
  // Notifications/Mutual navigate here with `homeTab=status` (+ timestamp)
  // when their hardware back is pressed, so this screen always lands on
  // the Status tab rather than whichever tab was active before.
  const {
    homeTab,
    homeTabAt,
    openComposerAt,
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
    viewUserId?: string | string[];
    viewUsername?: string | string[];
    viewName?: string | string[];
    viewAvatarUrl?: string | string[];
    viewUserAt?: string | string[];
    focusStatusId?: string | string[];
    focusStatusAt?: string | string[];
    focusCommentId?: string | string[];
  }>();
  // Pushed screens (Mutual bottom bar / back) navigate here with
  // homeTab+timestamp (and optionally openComposerAt for the Post
  // button). Consumed via the prev-value adjustment pattern so each
  // timestamp applies exactly once.
  const [prevHomeNav, setPrevHomeNav] = useState<{
    at: string | null;
    composerAt: string | null;
  }>({ at: null, composerAt: null });
  const firstNavParam = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  const homeTabAtValue = firstNavParam(homeTabAt);
  if (homeTabAtValue && homeTabAtValue !== prevHomeNav.at) {
    setPrevHomeNav((prev) => ({ ...prev, at: homeTabAtValue }));
    const tabParam = firstNavParam(homeTab);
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
  const openComposerAtValue = firstNavParam(openComposerAt);
  if (openComposerAtValue && openComposerAtValue !== prevHomeNav.composerAt) {
    setPrevHomeNav((prev) => ({ ...prev, composerAt: openComposerAtValue }));
    setViewingUser(null);
    setActiveTab("status");
    setWritePostOpen(true);
  }

  // Post author taps on pushed screens (e.g. search results) navigate
  // here with viewUser* params: open that author's profile in the shell.
  // Applied during render via the prev-value adjustment pattern so each
  // navigation timestamp is consumed exactly once.
  const [prevViewUserAt, setPrevViewUserAt] = useState<string | null>(null);
  const firstParam = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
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

  // Notification post-preview taps navigate here with focusStatus* params:
  // pin that exact post at the top of the Status feed. Same consume-once
  // prev-value pattern as viewUser* above.
  const [prevFocusStatusAt, setPrevFocusStatusAt] = useState<string | null>(
    null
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

  // Viewed profile loads from the API (no cache). Responses arriving
  // after switching users are discarded.
  useEffect(() => {
    if (!viewingUser) return;
    let cancelled = false;
    const targetId = viewingUser.id;

    if (viewingUser.username) {
      void getPublicUser(viewingUser.username)
        .then((next) => {
          if (cancelled) return;
          setViewedProfileState({ id: targetId, profile: next });
        })
        .catch(() => {
          if (cancelled) return;
          setViewedProfileState((prev) =>
            prev.id === targetId && !prev.profile
              ? { id: targetId, profile: null }
              : prev
          );
        });
    }

    return () => {
      cancelled = true;
    };
  }, [viewingUser]);

  // Hardware back per home tab:
  // - Chat (Messages) / Contacts: go straight to the Status tab, consume
  //   the press, no exit and no "Tap again to exit" toast.
  // - Status: double-back-to-exit — first press shows a small toast and
  //   arms a 2-second window; a second press inside the window exits (by
  //   returning false and letting the default back behavior run); after the
  //   window the next press starts a fresh toast/window.
  const insets = useSafeAreaInsets();
  const [showExitToast, setShowExitToast] = useState(false);
  const exitToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTabRef = useRef<HomeBottomTab>("status");
  const anyModalOpenRef = useRef(false);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    viewingUserRef.current = viewingUser;
  }, [viewingUser]);

  // Bottom navbar scroll visibility: report the active pane so only
  // its primary scroller drives show/hide. Panes stay mounted hidden
  // (display:'none'), so events from inactive panes are ignored by
  // the shared mechanism; each switch resets to a visible bar.
  const navBarActions = useNavBarActions();
  const chatScrollHandler = useNavBarScrollHandler("chat");
  useEffect(() => {
    navBarActions?.activateSource(viewingUser ? "profile" : activeTab);
  }, [activeTab, viewingUser, navBarActions]);

  useEffect(() => {
    anyModalOpenRef.current =
      newChatOpen || newGroupOpen || writePostOpen || menuChat !== null;
  }, [menuChat, newChatOpen, newGroupOpen, writePostOpen]);

  const disarmExitToast = useCallback(() => {
    if (exitToastTimerRef.current) {
      clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = null;
    }
    setShowExitToast(false);
  }, []);

  const handleSelectTab = useCallback(
    (tab: HomeBottomTab) => {
      setViewingUser(null);
      if (tab === "search") {
        setSearchOpen(true);
        return;
      }
      if (tab !== "status") disarmExitToast();
      setActiveTab(tab);
    },
    [disarmExitToast],
  );

  // Horizontal page swipes: Status ⇄ Search ⇄ Messages ⇄ Profile.
  // Passive touch tracking on the pane container only (the bottom bar,
  // including the Post action, sits outside it), so buttons, inputs,
  // list scrolling and media controls are unaffected. viewingUser counts
  // as Profile (last page); contacts counts as Messages (its entry point).
  const handleMainPageSwipe = useCallback(
    (info: HorizontalSwipeInfo) => {
      const current: MainPageKey = viewingUser
        ? "profile"
        : activeTab === "contacts"
          ? "chat"
          : (activeTab as MainPageKey);
      const idx = MAIN_PAGE_ORDER.indexOf(current);
      const targetIdx = info.direction === "left" ? idx + 1 : idx - 1;
      if (targetIdx < 0 || targetIdx >= MAIN_PAGE_ORDER.length) return;
      const target = MAIN_PAGE_ORDER[targetIdx];
      handleSelectTab(target);
    },
    [viewingUser, activeTab, handleSelectTab],
  );
  const mainPageSwipeHandlers = useHorizontalSwipe(handleMainPageSwipe);

  // Post author tap inside the shell: own author -> own Profile tab,
  // anyone else -> their profile pane replacing the active tab content.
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

  // Opens the full-screen media viewer for a tapped image/video.
  const handleOpenMedia = useCallback((item: StatusItem) => {
    setMediaViewerItem(item);
  }, []);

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

  const currentUserIdRef = useRef(currentUserId);
  useEffect(() => {
    currentUserIdRef.current = currentUserId;
    if (!currentUserId) return;
    return subscribeProfileUpdates(currentUserId, setProfile);
  }, [currentUserId]);

  // Focus-scoped: while Notifications/Mutual (or any pushed screen) covers
  // this screen, this handler is removed and theirs takes over.
  // Returning from pushed screens (e.g. the Settings page, which writes
  // the RAM/disk profile cache): resync own profile state from cache.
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
          // Viewing another user's profile: back to the previous tab.
          setViewingUser(null);
          return true;
        }
        if (
          activeTabRef.current === "search" ||
          activeTabRef.current === "chat" ||
          activeTabRef.current === "contacts" ||
          activeTabRef.current === "profile"
        ) {
          // Search/Messages/Contacts/Profile -> Status Home: switch tab and consume the
          // press. No exit, no toast, and make sure no exit window is armed.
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

  const loadHomeData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshingChats(true);
      else setLoadingChats(true);
      setChatsError(null);

      try {
        const profileVersionAtStart = getProfileCacheVersion(currentUserId);
        const quotaVersionAtStart = getPostEditQuotaVersion(currentUserId);
        const [convRes, myProf] = await Promise.all([
          listConversations({ page: 1, limit: 50 }),
          getMyProfile().catch(() => null),
        ]);
        setChats(convRes.items);
        setIsOffline(false);
        if (myProf && currentUserId) {
          if (myProf.postEditQuota) {
            setPostEditQuota(currentUserId, myProf.postEditQuota, {
              authoritative: false,
              expectedVersion: quotaVersionAtStart,
            });
          }
          if (getProfileCacheVersion(currentUserId) === profileVersionAtStart) {
            void saveCachedProfile(currentUserId, myProf, {
              authoritative: false,
            });
            setProfile(myProf);
          }
        }
        setChatsError(null);
      } catch (err) {
        if (isNetworkError(err)) {
          setIsOffline(true);
          setChatsError(null);
        } else {
          setChatsError(
            err instanceof Error
              ? err.message
              : "Failed to load conversations",
          );
        }
      } finally {
        setLoadingChats(false);
        setRefreshingChats(false);
      }
    },
    [currentUserId],
  );

  useEffect(() => {
    let active = true;

    void listConversations({ page: 1, limit: 50 })
      .then((convRes) => {
        if (!active) return;
        setChats(convRes.items);
        setIsOffline(false);
      })
      .catch((err) => {
        if (!active) return;
        if (isNetworkError(err)) {
          setIsOffline(true);
          setChatsError(null);
        } else {
          setChatsError(
            err instanceof Error ? err.message : "Failed to load conversations",
          );
        }
      });

    const profileVersionAtStart = getProfileCacheVersion(currentUserId);
    const quotaVersionAtStart = getPostEditQuotaVersion(currentUserId);
    void getMyProfile()
      .then((myProf) => {
        if (!active || !myProf || !currentUserId) return;
        if (myProf.postEditQuota) {
          setPostEditQuota(currentUserId, myProf.postEditQuota, {
            authoritative: false,
            expectedVersion: quotaVersionAtStart,
          });
        }
        if (getProfileCacheVersion(currentUserId) !== profileVersionAtStart) {
          return;
        }
        void saveCachedProfile(currentUserId, myProf, {
          authoritative: false,
        });
        setProfile(myProf);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    let mounted = true;
    let activeSocket: Awaited<ReturnType<typeof connectMobileSocket>> = null;

    const handleConnect = () => {
      if (!mounted) return;
      setSocketOnline(true);
      setIsOffline(false);
      void loadHomeData(true);
    };
    const handleDisconnect = () => {
      if (!mounted) return;
      setSocketOnline(false);
      // The shared banner debounces this, so brief socket dropouts do not
      // flash the offline message; a sustained disconnect shows it.
      setIsOffline(true);
    };

    const handleMessageNew = (msg: Message) => {
      // Dedupe: same message:new delivered twice must not double-increment.
      if (seenMessageIdsRef.current.has(msg.id)) return;
      seenMessageIdsRef.current.add(msg.id);
      if (seenMessageIdsRef.current.size > 200) {
        const oldest = seenMessageIdsRef.current.values().next().value;
        if (oldest) seenMessageIdsRef.current.delete(oldest);
      }

      setChats((prev) => {
        const exists = prev.some((c) => c.id === msg.conversationId);
        if (!exists) {
          void loadHomeData(true);
          return prev;
        }
        const isCurrentChat =
          getActivePushConversationId() === msg.conversationId;
        const isFromOther = msg.senderId !== currentUserId;
        return prev
          .map((c) => {
            if (c.id !== msg.conversationId) return c;
            return {
              ...c,
              lastMessage: msg.content || `[${msg.messageType}]`,
              lastMessageAt: msg.createdAt,
              // Same rule as the website: no badge for the open chat or own messages.
              unreadCount:
                isCurrentChat || !isFromOther ? 0 : c.unreadCount + 1,
            };
          })
          .sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            const ta = new Date(a.lastMessageAt ?? a.updatedAt).getTime();
            const tb = new Date(b.lastMessageAt ?? b.updatedAt).getTime();
            return tb - ta;
          });
      });
    };

    const handleConvRead = (payload: {
      conversationId: string;
      userId: string;
    }) => {
      if (payload.userId !== currentUserId) return;
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId ? { ...c, unreadCount: 0 } : c,
        ),
      );
    };

    const handleConvDeleted = (payload: { conversationId: string }) => {
      setChats((prev) => prev.filter((c) => c.id !== payload.conversationId));
    };

    const handleMuteUpdated = (payload: {
      conversationId: string;
      muted: boolean;
    }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId ? { ...c, muted: payload.muted } : c,
        ),
      );
    };

    const handleArchiveUpdated = (payload: {
      conversationId: string;
      archived: boolean;
    }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId
            ? { ...c, archived: payload.archived }
            : c,
        ),
      );
    };

    const handleUserOnline = (payload: { userId: string }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.participant?.id === payload.userId
            ? {
                ...c,
                online: true,
                participant: { ...c.participant, online: true },
              }
            : c,
        ),
      );
    };

    const handleUserOffline = (payload: {
      userId: string;
      lastSeen: string;
    }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.participant?.id === payload.userId
            ? {
                ...c,
                online: false,
                participant: {
                  ...c.participant,
                  online: false,
                  lastSeen: payload.lastSeen,
                },
              }
            : c,
        ),
      );
    };

    void connectMobileSocket().then((sock) => {
      if (!sock || !mounted) return;
      activeSocket = sock;
      setSocketOnline(sock.connected);
      sock.on("connect", handleConnect);
      sock.on("disconnect", handleDisconnect);
      sock.on(SOCKET_EVENTS.MESSAGE_NEW, handleMessageNew);
      sock.on(SOCKET_EVENTS.CONVERSATION_READ, handleConvRead);
      sock.on(SOCKET_EVENTS.CONVERSATION_DELETED, handleConvDeleted);
      sock.on(SOCKET_EVENTS.CONVERSATION_MUTE_UPDATED, handleMuteUpdated);
      sock.on(SOCKET_EVENTS.CONVERSATION_ARCHIVE_UPDATED, handleArchiveUpdated);
      sock.on(SOCKET_EVENTS.USER_ONLINE, handleUserOnline);
      sock.on(SOCKET_EVENTS.USER_OFFLINE, handleUserOffline);
    });

    // Foreground: re-kick the socket (token may have expired) and resync
    // conversations/unread counts missed while backgrounded.
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" || !mounted) return;
      void connectMobileSocket().then((sock) => {
        if (sock && mounted) setSocketOnline(sock.connected);
      });
      void loadHomeData();
    });

    return () => {
      mounted = false;
      appStateSub.remove();
      if (activeSocket) {
        activeSocket.off("connect", handleConnect);
        activeSocket.off("disconnect", handleDisconnect);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_NEW, handleMessageNew);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_READ, handleConvRead);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_DELETED, handleConvDeleted);
        activeSocket.off(
          SOCKET_EVENTS.CONVERSATION_MUTE_UPDATED,
          handleMuteUpdated,
        );
        activeSocket.off(
          SOCKET_EVENTS.CONVERSATION_ARCHIVE_UPDATED,
          handleArchiveUpdated,
        );
        activeSocket.off(SOCKET_EVENTS.USER_ONLINE, handleUserOnline);
        activeSocket.off(SOCKET_EVENTS.USER_OFFLINE, handleUserOffline);
      }
    };
  }, [currentUserId, loadHomeData]);

  const activeChats = useMemo(() => chats.filter((c) => !c.archived), [chats]);

  const unreadTotal = useMemo(
    () => activeChats.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [activeChats],
  );

  // Keep the OS app-icon badge in sync with the in-app unread total.
  useEffect(() => {
    void syncAppBadgeCount(unreadTotal);
  }, [unreadTotal]);

  const pinnedChats = useMemo(
    () => activeChats.filter((c) => c.pinned),
    [activeChats],
  );

  const effectiveFilter: DmFilter = dmFilter;

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeChats.filter((c) => {
      if (effectiveFilter === "unread" && c.unreadCount <= 0) return false;
      if (effectiveFilter === "groups" && c.type !== "group") return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        (c.lastMessage || "").toLowerCase().includes(q)
      );
    });
  }, [activeChats, effectiveFilter, searchQuery]);

  const openChatById = useCallback((conversationId: string) => {
    setChats((prev) =>
      prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c)),
    );
    router.push(`/(app)/chat/${conversationId}` as never);
  }, []);

  const handleOpenUserChat = useCallback(
    async (user: PublicUser | { id: string }) => {
      try {
        const { conversation } = await createConversation({
          participantId: user.id,
        });
        setNewChatOpen(false);
        setChats((prev) => [
          conversation,
          ...prev.filter((c) => c.id !== conversation.id),
        ]);
        openChatById(conversation.id);
      } catch (err) {
        Alert.alert(
          "Could not open chat",
          err instanceof Error ? err.message : "Please try again.",
        );
      }
    },
    [openChatById],
  );

  // Stable callback identities for the memoized tab panes below (the
  // panes re-render only when their data actually changes, not on every
  // home-shell update such as socket/search state changes).
  const openSettings = useCallback(() => {
    router.push("/settings" as never);
  }, []);

  // Stable row handlers + memoized chat-list chrome (same pattern as the
  // Status feed): ConversationRow is memoized, so these identities must
  // not change per render or every row re-renders on socket/search updates.
  const handleConversationPress = useCallback(
    (chat: Chat) => openChatById(chat.id),
    [openChatById]
  );
  const handleConversationMenu = useCallback((chat: Chat) => {
    setMenuChat(chat);
  }, []);
  const handleNavPost = useCallback(() => {
    setViewingUser(null);
    setWritePostOpen(true);
  }, []);

  const renderChatItem = useCallback(
    ({ item }: { item: Chat }) => (
      <ConversationRow
        chat={item}
        onPress={handleConversationPress}
        onOpenMenu={handleConversationMenu}
      />
    ),
    [handleConversationPress, handleConversationMenu]
  );

  const chatRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={refreshingChats}
        onRefresh={() => void loadHomeData(true)}
        tintColor={Brand.colors.primary}
      />
    ),
    [refreshingChats, loadHomeData]
  );

  const chatListEmpty = useMemo(
    () => (
      <View style={styles.centered}>
        <Text style={[styles.emptyTitle, { color: theme.text }]}>
          {searchQuery.trim()
            ? "No matching conversations"
            : effectiveFilter === "unread"
              ? "All caught up!"
              : effectiveFilter === "groups"
                ? "No groups yet"
                : "No conversations yet"}
        </Text>
        <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
          Tap the compose icon to start messaging on QMeet.
        </Text>
      </View>
    ),
    [searchQuery, effectiveFilter, theme]
  );

  const activeOwnProfile =
    profile && profile.id === currentUserId
      ? profile
      : currentUserId
        ? getMemoryCachedProfile(currentUserId)
        : null;
  const displayName =
    activeOwnProfile?.name || session?.user.name || "QMeet User";
  const displayAvatar =
    activeOwnProfile?.avatarUrl ?? session?.user.avatarUrl ?? null;
  const viewedProfile =
    viewingUser && viewedProfileState.id === viewingUser.id
      ? viewedProfileState.profile
      : null;

  // Keep-mounted tab panes: a pane mounts on its first visit and then
  // stays mounted (hidden with display:'none' when inactive), so tab
  // switches never remount screens, lose scroll/state, or repeat
  // mount-time API work. Prev-value adjustment (same pattern as the
  // viewUser* params above) records each visited tab exactly once.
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
  // Explicit match like the other panes: an exclusion list here would
  // also show the chat pane on the Search tab, splitting the screen.
  const showChat = !viewingUser && activeTab === "chat";

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.background }]}
      edges={["top", "bottom"]}
    >
      {IS_ANDROID_14_PLUS &&
      !fullScreenCallAllowed &&
      !fullScreenPromptDismissed ? (
        <View
          style={[
            styles.fsiBanner,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <Text style={[styles.fsiBannerText, { color: theme.text }]}>
            Enable full-screen incoming calls so calls appear over your lock screen.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Enable full-screen incoming calls"
            onPress={() => void openFullScreenIntentSettings()}
            style={[
              styles.fsiEnableBtn,
              { backgroundColor: Brand.colors.primary },
            ]}
          >
            <Text
              style={{
                color: Brand.colors.primaryForeground,
                fontSize: 12,
                fontWeight: "700",
              }}
            >
              Enable
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Dismiss full-screen call prompt"
            onPress={() => setFullScreenPromptDismissed(true)}
            hitSlop={8}
          >
            <Text style={{ color: theme.textSecondary, fontSize: 12, fontWeight: "600" }}>
              Dismiss
            </Text>
          </Pressable>
        </View>
      ) : null}
      {/* Main content area (passive horizontal page-swipe tracking) */}
      <View
        style={[styles.mainPane, { backgroundColor: theme.background }]}
        {...mainPageSwipeHandlers}
      >
        {/* Tab panes: mounted on first visit, then kept mounted and
            toggled with display:'none' (see visitedTabs above) so tab
            switches are instant and state/scroll/data survive. The
            viewed-user pane still mounts per user (its identity is the
            viewed user, not a tab). */}
        {viewingUser ? (
          <ProfilePanel
            currentUserId={currentUserId}
            viewedUserId={viewingUser.id}
            isOwnProfile={false}
            name={viewedProfile?.name ?? viewingUser.name}
            username={viewedProfile?.username ?? viewingUser.username}
            avatarUrl={viewedProfile?.avatarUrl ?? viewingUser.avatarUrl}
            bio={viewedProfile?.bio}
            mutualCount={viewedProfile?.mutualCount}
            isVerified={viewedProfile?.isVerified ?? viewingUser.isVerified}
            chats={chats}
            isOffline={isOffline}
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
            ]}>
            <StatusPanel
              currentUserId={currentUserId}
              chats={chats}
              refreshKey={statusRefreshKey}
              isOffline={isOffline}
              focusStatus={focusStatus}
              isPaneActive={!viewingUser && activeTab === "status"}
              onOpenAuthorProfile={openViewedProfile}
              onOpenMedia={handleOpenMedia}
              onOpenComposer={handleNavPost}
            />
          </View>
        ) : null}
        {visitedTabs.has("chat") ? (
          <View
            style={[
              styles.flex,
              showChat ? styles.paneVisible : styles.paneHidden,
            ]}>
            {/* Conversation Header with Search */}
            <View
              style={[styles.convHeader, { borderBottomColor: theme.border }]}
            >
              <View style={styles.convHeaderTop}>
                <Text style={[styles.convTitle, { color: theme.text }]}>
                  Message
                </Text>
                <View style={styles.convHeaderActions}>
                  <Pressable
                    accessibilityLabel="Contacts"
                    accessibilityRole="button"
                    hitSlop={4}
                    onPress={() => setActiveTab("contacts")}
                    style={({ pressed }) => [
                      styles.headerIconBtn,
                      {
                        backgroundColor: theme.backgroundElement,
                        borderColor: theme.border,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}
                  >
                    <SymbolView
                      name={{
                        ios: "person.2.fill",
                        android: "people",
                        web: "people",
                      }}
                      size={17}
                      tintColor={theme.text}
                    />
                  </Pressable>
                  <Pressable
                    accessibilityLabel="New conversation"
                    onPress={() =>
                      dmFilter === "groups"
                        ? setNewGroupOpen(true)
                        : setNewChatOpen(true)
                    }
                    style={({ pressed }) => [
                      styles.headerPlusBtn,
                      { backgroundColor: Brand.colors.primary },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <SymbolView
                      name={{
                        ios: "square.and.pencil",
                        android: "edit",
                        web: "edit",
                      }}
                      size={16}
                      tintColor={Brand.colors.primaryForeground}
                    />
                  </Pressable>
                </View>
              </View>

              {dmFilter !== "favorites" ? (
                <View
                  style={[
                    styles.searchBox,
                    { backgroundColor: theme.card, borderColor: theme.border },
                  ]}
                >
                  <SymbolView
                    name={{
                      ios: "magnifyingglass",
                      android: "search",
                      web: "search",
                    }}
                    size={16}
                    tintColor={theme.textSecondary}
                  />
                  <TextInput
                    value={searchQuery}
                    onChangeText={setSearchQuery}
                    placeholder="Search conversations..."
                    placeholderTextColor={theme.textSecondary}
                    style={[styles.searchInput, { color: theme.text }]}
                  />
                  {searchQuery ? (
                    <Pressable onPress={() => setSearchQuery("")} hitSlop={8}>
                      <SymbolView
                        name={{
                          ios: "xmark.circle.fill",
                          android: "close",
                          web: "close",
                        }}
                        size={16}
                        tintColor={theme.textSecondary}
                      />
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {/* Direct Messages Section & Filter Pills */}
              <View style={styles.sectionHeader}>
                <Text
                  style={[styles.sectionLabel, { color: theme.textSecondary }]}
                >
                  {dmFilter === "favorites"
                    ? "FAVORITES"
                    : dmFilter === "groups"
                      ? "GROUP CHANNELS"
                      : "DIRECT MESSAGES"}
                </Text>
              </View>

              <OfflineBanner visible={isOffline} />

              <View style={styles.filterRow}>
                {(
                  [
                    { id: "all", label: "All" },
                    {
                      id: "unread",
                      label:
                        unreadTotal > 0 ? `Unread (${unreadTotal})` : "Unread",
                    },
                    { id: "groups", label: "Groups" },
                    { id: "favorites", label: "Favorites" },
                  ] as const
                ).map((f) => {
                  const active = dmFilter === f.id;
                  return (
                    <Pressable
                      key={f.id}
                      onPress={() => setDmFilter(f.id)}
                      style={[
                        styles.filterPill,
                        {
                          backgroundColor: active
                            ? Brand.colors.primary
                            : theme.backgroundElement,
                          borderColor: active
                            ? Brand.colors.primaryRing
                            : theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.filterText,
                          {
                            color: active
                              ? Brand.colors.primaryForeground
                              : theme.textSecondary,
                          },
                        ]}
                      >
                        {f.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Conversation List / Favorites */}
            {dmFilter === "favorites" ? (
              <FavoritesPanel
                hideHeader
                pinnedChats={pinnedChats}
                onOpenChat={handleConversationPress}
                onOpenChatById={openChatById}
                onOpenMenu={handleConversationMenu}
              />
            ) : loadingChats && chats.length === 0 ? (
              <View style={styles.centered}>
                <ActivityIndicator color={Brand.colors.primary} />
              </View>
            ) : chatsError && chats.length === 0 ? (
              <View style={styles.centered}>
                <Text style={[styles.errorText, { color: theme.error }]}>
                  {chatsError}
                </Text>
                <Pressable
                  onPress={() => void loadHomeData()}
                  style={[styles.retryBtn, { borderColor: theme.border }]}
                >
                  <Text style={{ color: theme.text, fontWeight: "600" }}>
                    Retry
                  </Text>
                </Pressable>
              </View>
            ) : (
              <FlatList
                data={filteredChats}
                keyExtractor={chatListKeyExtractor}
                contentContainerStyle={styles.listContent}
                initialNumToRender={10}
                windowSize={7}
                maxToRenderPerBatch={6}
                removeClippedSubviews={Platform.OS === "android"}
                onScroll={chatScrollHandler}
                scrollEventThrottle={16}
                refreshControl={chatRefreshControl}
                ListEmptyComponent={chatListEmpty}
                renderItem={renderChatItem}
              />
            )}
          </View>
        ) : null}
        {visitedTabs.has("contacts") ? (
          <View
            style={[
              styles.flex,
              !viewingUser && activeTab === "contacts"
                ? styles.paneVisible
                : styles.paneHidden,
            ]}>
            <ContactsPanel onSelectUser={handleOpenUserChat} />
          </View>
        ) : null}
        {visitedTabs.has("profile") ? (
          <View
            style={[
              styles.flex,
              !viewingUser && activeTab === "profile"
                ? styles.paneVisible
                : styles.paneHidden,
            ]}>
            <ProfilePanel
              currentUserId={currentUserId}
              viewedUserId={currentUserId}
              isOwnProfile
              name={displayName}
              username={activeOwnProfile?.username ?? ""}
              avatarUrl={displayAvatar}
              bio={activeOwnProfile?.bio}
              mutualCount={activeOwnProfile?.mutualCount}
              isVerified={activeOwnProfile?.isVerified}
              chats={chats}
              isOffline={isOffline}
              refreshKey={statusRefreshKey}
              onEditProfile={openSettings}
              onOpenAuthorProfile={openViewedProfile}
            />
          </View>
        ) : null}
      </View>

      <BottomNavBar
        activeTab={viewingUser ? "profile" : activeTab}
        unreadTotal={unreadTotal}
        avatarUrl={displayAvatar}
        name={displayName}
        online={socketOnline}
        onSelectTab={handleSelectTab}
        onPost={handleNavPost}
      />

      {showExitToast ? (
        <View
          pointerEvents="none"
          style={[styles.exitToastWrap, { bottom: insets.bottom + 80 }]}
        >
          <View style={styles.exitToast}>
            <Text style={styles.exitToastText}>Tap again to exit</Text>
          </View>
        </View>
      ) : null}

      {/* Conversation Menu Modal */}
      <Modal
        visible={Boolean(menuChat)}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuChat(null)}
      >
        <View style={styles.menuBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setMenuChat(null)}
            accessibilityRole="button"
            accessibilityLabel="Close menu"
          />
          {menuChat ? (
            <View
              style={[
                styles.menuCard,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.menuTitle, { color: theme.text }]}
              >
                {menuChat.name}
              </Text>

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  void pinConversation(target.id, !target.pinned).then(() =>
                    loadHomeData(true),
                  );
                }}
                style={styles.menuAction}
              >
                <Text style={[styles.menuActionText, { color: theme.text }]}>
                  {menuChat.pinned ? "Unpin conversation" : "Pin conversation"}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  void muteConversation(target.id, !target.muted).then(() =>
                    loadHomeData(true),
                  );
                }}
                style={styles.menuAction}
              >
                <Text style={[styles.menuActionText, { color: theme.text }]}>
                  {menuChat.muted
                    ? "Unmute notifications"
                    : "Mute notifications"}
                </Text>
              </Pressable>

              {menuChat.unreadCount > 0 ? (
                <Pressable
                  onPress={() => {
                    const target = menuChat;
                    setMenuChat(null);
                    void markConversationRead(target.id).then(() =>
                      setChats((prev) =>
                        prev.map((c) =>
                          c.id === target.id ? { ...c, unreadCount: 0 } : c,
                        ),
                      ),
                    );
                  }}
                  style={styles.menuAction}
                >
                  <Text style={[styles.menuActionText, { color: theme.text }]}>
                    Mark as read
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  void archiveConversation(target.id, !target.archived).then(
                    () => loadHomeData(true),
                  );
                }}
                style={styles.menuAction}
              >
                <Text style={[styles.menuActionText, { color: theme.text }]}>
                  {menuChat.archived ? "Unarchive" : "Archive conversation"}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  if (
                    target.type === "group" &&
                    target.currentUserRole === "admin"
                  ) {
                    void deleteGroup(target.id).then(() => loadHomeData(true));
                  } else if (target.type === "group") {
                    void leaveGroup(target.id).then(() => loadHomeData(true));
                  } else {
                    void deleteConversation(target.id).then(() =>
                      loadHomeData(true),
                    );
                  }
                }}
                style={styles.menuAction}
              >
                <Text style={[styles.menuActionText, { color: theme.error }]}>
                  {menuChat.type === "group"
                    ? menuChat.currentUserRole === "admin"
                      ? "Delete group"
                      : "Leave group"
                    : "Delete conversation"}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>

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
          setChats((prev) => [group, ...prev.filter((c) => c.id !== group.id)]);
          openChatById(group.id);
        }}
      />

      <StatusUserSearchModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenPosts={handleOpenUserPosts}
      />

      <StatusComposerModal
        visible={writePostOpen}
        onClose={() => setWritePostOpen(false)}
        onStatusPosted={() => {
          setWritePostOpen(false);
          setStatusRefreshKey((k) => k + 1);
        }}
      />

      <StatusMediaViewer
        visible={mediaViewerItem !== null}
        item={mediaViewerItem as StatusItem}
        onClose={() => setMediaViewerItem(null)}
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
  convHeader: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
    paddingBottom: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  convHeaderTop: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  convTitle: { fontSize: 20, fontWeight: "700", letterSpacing: -0.3 },
  convHeaderActions: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  headerIconBtn: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  headerPlusBtn: {
    alignItems: "center",
    borderRadius: 12,
    height: 34,
    justifyContent: "center",
    width: 34,
  },
  searchBox: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  sectionHeader: { paddingTop: 2 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  filterRow: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  filterPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  filterText: { fontSize: 12, fontWeight: "700" },
  listContent: { gap: 4, padding: 10 },
  centered: {
    alignItems: "center",
    flex: 1,
    gap: 8,
    justifyContent: "center",
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  emptySub: { fontSize: 13, textAlign: "center" },
  errorText: { fontSize: 13, textAlign: "center" },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  menuBackdrop: {
    backgroundColor: "rgba(0,0,0,0.45)",
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  menuCard: {
    borderRadius: 18,
    borderWidth: 1,
    gap: 4,
    padding: 14,
  },
  menuTitle: {
    fontSize: 15,
    fontWeight: "700",
    marginBottom: 6,
    paddingHorizontal: 6,
  },
  menuAction: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 11,
  },
  menuActionText: { fontSize: 14, fontWeight: "600" },
  offlineBanner: {
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  offlineText: { fontSize: 12, fontWeight: "600" },
  fsiBanner: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  fsiBannerText: { flex: 1, fontSize: 12, fontWeight: "600" },
  fsiEnableBtn: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  exitToastWrap: {
    alignItems: "center",
    left: 0,
    position: "absolute",
    right: 0,
  },
  exitToast: {
    backgroundColor: "#273A48",
    borderColor: "rgba(255,255,255,0.18)",
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  exitToastText: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
});
