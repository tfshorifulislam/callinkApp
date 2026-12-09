import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BottomProfileBar } from '@/components/home/BottomProfileBar';
import { ContactsPanel } from '@/components/home/ContactsPanel';
import { ConversationRow } from '@/components/home/ConversationRow';
import { CreatePostModal } from '@/components/home/CreatePostModal';
import { FavoritesPanel } from '@/components/home/FavoritesPanel';
import { LeftNavRail, type HomeRailTab } from '@/components/home/LeftNavRail';
import { NewChatModal } from '@/components/home/NewChatModal';
import { NewGroupModal } from '@/components/home/NewGroupModal';
import { SettingsModal } from '@/components/home/SettingsModal';
import { StatusPanel } from '@/components/home/StatusPanel';
import { PostsPanel } from '@/components/home/PostsPanel';
import { CallinkMark } from '@/components/brand/callink-logo';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import {
  archiveConversation,
  createConversation,
  deleteConversation,
  deleteGroup,
  leaveGroup,
  listConversations,
  muteConversation,
  pinConversation,
} from '@/services/api/conversations.api';
import { markConversationRead } from '@/services/api/messages.api';
import { getMyProfile, updateMySettings } from '@/services/api/users.api';
import {
  isNetworkError,
  loadCachedConversations,
  saveCachedConversations,
} from '@/services/cache/offline-cache';
import {
  getActivePushConversationId,
  syncAppBadgeCount,
} from '@/services/notifications/push-notifications';
import { connectMobileSocket, SOCKET_EVENTS } from '@/services/socket';
import type { Chat, Message, PublicUser, UserProfile } from '@/types/chat';

type DmFilter = 'all' | 'unread' | 'groups';

export default function HomeScreen() {
  const { session, signOut, updateSessionUser } = useAuth();
  const theme = useTheme();
  const currentUserId = session?.user.id ?? '';

  const [activeTab, setActiveTab] = useState<HomeRailTab>('chat');
  const [dmFilter, setDmFilter] = useState<DmFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [chats, setChats] = useState<Chat[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [refreshingChats, setRefreshingChats] = useState(false);
  const [chatsError, setChatsError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [socketOnline, setSocketOnline] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [menuChat, setMenuChat] = useState<Chat | null>(null);
  const [createPostOpen, setCreatePostOpen] = useState(false);

  const seenMessageIdsRef = useRef<Set<string>>(new Set());

  const loadHomeData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshingChats(true);
    else setLoadingChats(true);
    setChatsError(null);

    try {
      const [convRes, myProf] = await Promise.all([
        listConversations({ page: 1, limit: 50 }),
        getMyProfile().catch(() => null),
      ]);
      setChats(convRes.items);
      setIsOffline(false);
      void saveCachedConversations(currentUserId, convRes.items);
      if (myProf) setProfile(myProf);
    } catch (err) {
      const cached = await loadCachedConversations(currentUserId);
      if (cached.length > 0 || isNetworkError(err)) {
        setIsOffline(true);
        if (cached.length > 0) {
          setChats(cached);
          setChatsError(null);
        } else {
          setChatsError(
            err instanceof Error ? err.message : 'Failed to load conversations'
          );
        }
      } else {
        setChatsError(
          err instanceof Error ? err.message : 'Failed to load conversations'
        );
      }
    } finally {
      setLoadingChats(false);
      setRefreshingChats(false);
    }
  }, [currentUserId]);

  useEffect(() => {
    let active = true;

    void loadCachedConversations(currentUserId).then((cached) => {
      if (active && cached.length > 0) {
        setChats(cached);
        setLoadingChats(false);
      }
    });

    void Promise.all([
      listConversations({ page: 1, limit: 50 }),
      getMyProfile().catch(() => null),
    ])
      .then(([convRes, myProf]) => {
        if (!active) return;
        setChats(convRes.items);
        setIsOffline(false);
        void saveCachedConversations(currentUserId, convRes.items);
        if (myProf) setProfile(myProf);
        setChatsError(null);
      })
      .catch(async (err) => {
        if (!active) return;
        const cached = await loadCachedConversations(currentUserId);
        if (!active) return;
        if (cached.length > 0 || isNetworkError(err)) {
          setIsOffline(true);
          if (cached.length > 0) {
            setChats(cached);
            setChatsError(null);
            return;
          }
        }
        setChatsError(
          err instanceof Error ? err.message : 'Failed to load conversations'
        );
      })
      .finally(() => {
        if (active) setLoadingChats(false);
      });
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
      if (mounted) setSocketOnline(false);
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
              unreadCount: isCurrentChat || !isFromOther ? 0 : c.unreadCount + 1,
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

    const handleConvRead = (payload: { conversationId: string; userId: string }) => {
      if (payload.userId !== currentUserId) return;
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId ? { ...c, unreadCount: 0 } : c
        )
      );
    };

    const handleConvDeleted = (payload: { conversationId: string }) => {
      setChats((prev) => prev.filter((c) => c.id !== payload.conversationId));
    };

    const handleMuteUpdated = (payload: { conversationId: string; muted: boolean }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId ? { ...c, muted: payload.muted } : c
        )
      );
    };

    const handleArchiveUpdated = (payload: {
      conversationId: string;
      archived: boolean;
    }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.id === payload.conversationId ? { ...c, archived: payload.archived } : c
        )
      );
    };

    const handleUserOnline = (payload: { userId: string }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.participant?.id === payload.userId
            ? { ...c, online: true, participant: { ...c.participant, online: true } }
            : c
        )
      );
    };

    const handleUserOffline = (payload: { userId: string; lastSeen: string }) => {
      setChats((prev) =>
        prev.map((c) =>
          c.participant?.id === payload.userId
            ? {
                ...c,
                online: false,
                participant: { ...c.participant, online: false, lastSeen: payload.lastSeen },
              }
            : c
        )
      );
    };

    void connectMobileSocket().then((sock) => {
      if (!sock || !mounted) return;
      activeSocket = sock;
      setSocketOnline(sock.connected);
      sock.on('connect', handleConnect);
      sock.on('disconnect', handleDisconnect);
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
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active' || !mounted) return;
      void connectMobileSocket().then((sock) => {
        if (sock && mounted) setSocketOnline(sock.connected);
      });
      void loadHomeData();
    });

    return () => {
      mounted = false;
      appStateSub.remove();
      if (activeSocket) {
        activeSocket.off('connect', handleConnect);
        activeSocket.off('disconnect', handleDisconnect);
        activeSocket.off(SOCKET_EVENTS.MESSAGE_NEW, handleMessageNew);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_READ, handleConvRead);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_DELETED, handleConvDeleted);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_MUTE_UPDATED, handleMuteUpdated);
        activeSocket.off(SOCKET_EVENTS.CONVERSATION_ARCHIVE_UPDATED, handleArchiveUpdated);
        activeSocket.off(SOCKET_EVENTS.USER_ONLINE, handleUserOnline);
        activeSocket.off(SOCKET_EVENTS.USER_OFFLINE, handleUserOffline);
      }
    };
  }, [currentUserId, loadHomeData]);

  const activeChats = useMemo(
    () => chats.filter((c) => !c.archived),
    [chats]
  );

  const unreadTotal = useMemo(
    () => activeChats.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [activeChats]
  );

  // Keep the OS app-icon badge in sync with the in-app unread total.
  useEffect(() => {
    void syncAppBadgeCount(unreadTotal);
  }, [unreadTotal]);

  const pinnedChats = useMemo(
    () => activeChats.filter((c) => c.pinned),
    [activeChats]
  );

  const effectiveFilter: DmFilter = activeTab === 'groups' ? 'groups' : dmFilter;

  const filteredChats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeChats.filter((c) => {
      if (effectiveFilter === 'unread' && c.unreadCount <= 0) return false;
      if (effectiveFilter === 'groups' && c.type !== 'group') return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        (c.lastMessage || '').toLowerCase().includes(q)
      );
    });
  }, [activeChats, effectiveFilter, searchQuery]);

  const openChatById = useCallback((conversationId: string) => {
    setChats((prev) =>
      prev.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c))
    );
    router.push(`/(app)/chat/${conversationId}` as never);
  }, []);

  const handleOpenUserChat = useCallback(
    async (user: PublicUser | { id: string }) => {
      try {
        const { conversation } = await createConversation({ participantId: user.id });
        setNewChatOpen(false);
        setChats((prev) => [
          conversation,
          ...prev.filter((c) => c.id !== conversation.id),
        ]);
        openChatById(conversation.id);
      } catch (err) {
        Alert.alert(
          'Could not open chat',
          err instanceof Error ? err.message : 'Please try again.'
        );
      }
    },
    [openChatById]
  );

  const handleToggleNotifications = async () => {
    const current = profile?.settings?.soundsEnabled ?? true;
    const next = !current;
    if (profile?.settings) {
      setProfile({ ...profile, settings: { ...profile.settings, soundsEnabled: next } });
    }
    try {
      const saved = await updateMySettings({ soundsEnabled: next });
      setProfile((prev) => (prev ? { ...prev, settings: saved } : prev));
    } catch {
      // Revert if failed
      if (profile?.settings) {
        setProfile({ ...profile, settings: { ...profile.settings, soundsEnabled: current } });
      }
    }
  };

  const displayName = profile?.name || session?.user.name || 'Callink User';
  const displayUsername = profile?.username;
  const displayAvatar = profile?.avatarUrl ?? session?.user.avatarUrl ?? null;
  const notificationsEnabled = profile?.settings?.soundsEnabled ?? true;

  // Status and Posts are dedicated full-screen sections: they hide the
  // left sidebar and bottom profile bar to occupy the whole screen.
  const isFullScreenTab = activeTab === 'status' || activeTab === 'posts';

  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: theme.background }]}
      edges={['top', 'bottom']}>
      {/* Discord-like workspace: left sidebar + main content area */}
      <View style={styles.workspace}>
        {/* Left navigation sidebar — hidden on full-screen sections (Status, Posts) */}
        {!isFullScreenTab ? (
          <LeftNavRail
            activeTab={activeTab}
            unreadTotal={unreadTotal}
            onSelectTab={(tab) => {
              setActiveTab(tab);
            }}
            onNewAction={() => {
              const tab = activeTab as HomeRailTab;
              if (tab === 'groups') setNewGroupOpen(true);
              else if (tab === 'posts') setCreatePostOpen(true);
              else setNewChatOpen(true);
            }}
          />
        ) : null}

        {/* Main content area */}
        <View style={[styles.mainPane, { backgroundColor: theme.background }]}>
          {activeTab === 'status' ? (
            <StatusPanel
              currentUserId={currentUserId}
              chats={chats}
              onBack={() => setActiveTab('chat')}
              onOpenChatWithUser={(userId) => void handleOpenUserChat({ id: userId })}
            />
          ) : activeTab === 'posts' ? (
            <PostsPanel
              currentUser={
                (profile ??
                  (session?.user
                    ? {
                        id: session.user.id,
                        name: session.user.name,
                        username: '',
                        avatarUrl: session.user.avatarUrl ?? null,
                        bio: '',
                        online: false,
                        lastSeen: null,
                      }
                    : null)) as PublicUser | null
              }
              onCreatePost={() => setCreatePostOpen(true)}
            />
          ) : activeTab === 'contacts' ? (
            <ContactsPanel onSelectUser={(u) => void handleOpenUserChat(u)} />
          ) : activeTab === 'favorites' ? (
            <FavoritesPanel
              pinnedChats={pinnedChats}
              onOpenChat={(c) => openChatById(c.id)}
              onOpenChatById={openChatById}
              onOpenMenu={(c) => setMenuChat(c)}
            />
          ) : (
            <View style={styles.flex}>
              {/* Conversation Header with Search */}
              <View style={[styles.convHeader, { borderBottomColor: theme.border }]}>
                <View style={styles.convHeaderTop}>
                  <CallinkMark size={26} />
                  <Text style={[styles.convTitle, { color: theme.text }]}>
                    {activeTab === 'groups' ? 'Groups' : 'Message'}
                  </Text>
                  <Pressable
                    accessibilityLabel="New conversation"
                    onPress={() =>
                      activeTab === 'groups' ? setNewGroupOpen(true) : setNewChatOpen(true)
                    }
                    style={({ pressed }) => [
                      styles.headerPlusBtn,
                      { backgroundColor: Brand.colors.primary },
                      pressed && { opacity: 0.85 },
                    ]}>
                    <SymbolView
                      name={{ ios: 'square.and.pencil', android: 'edit', web: 'edit' }}
                      size={16}
                      tintColor={Brand.colors.primaryForeground}
                    />
                  </Pressable>
                </View>

                <View
                  style={[
                    styles.searchBox,
                    { backgroundColor: theme.card, borderColor: theme.border },
                  ]}>
                  <SymbolView
                    name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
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
                    <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                      <SymbolView
                        name={{ ios: 'xmark.circle.fill', android: 'close', web: 'close' }}
                        size={16}
                        tintColor={theme.textSecondary}
                      />
                    </Pressable>
                  ) : null}
                </View>

                {/* Direct Messages Section & Filter Pills */}
                <View style={styles.sectionHeader}>
                  <Text style={[styles.sectionLabel, { color: theme.textSecondary }]}>
                    {activeTab === 'groups' ? 'GROUP CHANNELS' : 'DIRECT MESSAGES'}
                  </Text>
                </View>

                {isOffline ? (
                  <View
                    style={[
                      styles.offlineBanner,
                      { backgroundColor: theme.brandSoft, borderColor: theme.border },
                    ]}>
                    <SymbolView
                      name={{ ios: 'wifi.slash', android: 'cloud_off', web: 'cloud_off' }}
                      size={14}
                      tintColor={Brand.colors.primaryForeground}
                    />
                    <Text
                      style={[
                        styles.offlineText,
                        { color: Brand.colors.primaryForeground },
                      ]}>
                      Offline — showing cached conversations
                    </Text>
                  </View>
                ) : null}

                {activeTab === 'chat' ? (
                  <View style={styles.filterRow}>
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'unread', label: unreadTotal > 0 ? `Unread (${unreadTotal})` : 'Unread' },
                        { id: 'groups', label: 'Groups' },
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
                          ]}>
                          <Text
                            style={[
                              styles.filterText,
                              {
                                color: active
                                  ? Brand.colors.primaryForeground
                                  : theme.textSecondary,
                              },
                            ]}>
                            {f.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>

              {/* Conversation List */}
              {loadingChats && chats.length === 0 ? (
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
                    style={[styles.retryBtn, { borderColor: theme.border }]}>
                    <Text style={{ color: theme.text, fontWeight: '600' }}>Retry</Text>
                  </Pressable>
                </View>
              ) : (
                <FlatList
                  data={filteredChats}
                  keyExtractor={(item) => item.id}
                  contentContainerStyle={styles.listContent}
                  refreshControl={
                    <RefreshControl
                      refreshing={refreshingChats}
                      onRefresh={() => void loadHomeData(true)}
                      tintColor={Brand.colors.primary}
                    />
                  }
                  ListEmptyComponent={
                    <View style={styles.centered}>
                      <Text style={[styles.emptyTitle, { color: theme.text }]}>
                        {searchQuery.trim()
                          ? 'No matching conversations'
                          : effectiveFilter === 'unread'
                            ? 'All caught up!'
                            : effectiveFilter === 'groups'
                              ? 'No groups yet'
                              : 'No conversations yet'}
                      </Text>
                      <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                        Tap the compose icon to start messaging on Callink.
                      </Text>
                    </View>
                  }
                  renderItem={({ item }) => (
                    <ConversationRow
                      chat={item}
                      onPress={(c) => openChatById(c.id)}
                      onOpenMenu={(c) => setMenuChat(c)}
                    />
                  )}
                />
              )}
            </View>
          )}
        </View>
      </View>

      {!isFullScreenTab ? (
        <BottomProfileBar
          name={displayName}
          username={displayUsername}
          avatarUrl={displayAvatar}
          online={socketOnline}
          notificationsEnabled={notificationsEnabled}
          onToggleNotifications={() => void handleToggleNotifications()}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      ) : null}

      {/* Conversation Menu Modal */}
      <Modal
        visible={Boolean(menuChat)}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuChat(null)}>
        <Pressable style={styles.menuBackdrop} onPress={() => setMenuChat(null)}>
          {menuChat ? (
            <View
              style={[
                styles.menuCard,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}>
              <Text numberOfLines={1} style={[styles.menuTitle, { color: theme.text }]}>
                {menuChat.name}
              </Text>

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  void pinConversation(target.id, !target.pinned).then(() =>
                    loadHomeData(true)
                  );
                }}
                style={styles.menuAction}>
                <Text style={[styles.menuActionText, { color: theme.text }]}>
                  {menuChat.pinned ? 'Unpin conversation' : 'Pin conversation'}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  void muteConversation(target.id, !target.muted).then(() =>
                    loadHomeData(true)
                  );
                }}
                style={styles.menuAction}>
                <Text style={[styles.menuActionText, { color: theme.text }]}>
                  {menuChat.muted ? 'Unmute notifications' : 'Mute notifications'}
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
                          c.id === target.id ? { ...c, unreadCount: 0 } : c
                        )
                      )
                    );
                  }}
                  style={styles.menuAction}>
                  <Text style={[styles.menuActionText, { color: theme.text }]}>
                    Mark as read
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  void archiveConversation(target.id, !target.archived).then(() =>
                    loadHomeData(true)
                  );
                }}
                style={styles.menuAction}>
                <Text style={[styles.menuActionText, { color: theme.text }]}>
                  {menuChat.archived ? 'Unarchive' : 'Archive conversation'}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  const target = menuChat;
                  setMenuChat(null);
                  if (target.type === 'group' && target.currentUserRole === 'admin') {
                    void deleteGroup(target.id).then(() => loadHomeData(true));
                  } else if (target.type === 'group') {
                    void leaveGroup(target.id).then(() => loadHomeData(true));
                  } else {
                    void deleteConversation(target.id).then(() => loadHomeData(true));
                  }
                }}
                style={styles.menuAction}>
                <Text style={[styles.menuActionText, { color: theme.error }]}>
                  {menuChat.type === 'group'
                    ? menuChat.currentUserRole === 'admin'
                      ? 'Delete group'
                      : 'Leave group'
                    : 'Delete conversation'}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </Pressable>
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

      <CreatePostModal
        visible={createPostOpen}
        onClose={() => setCreatePostOpen(false)}
        onPostCreated={() => {
          setCreatePostOpen(false);
        }}
      />

      <SettingsModal
        visible={settingsOpen}
        profile={profile}
        onClose={() => setSettingsOpen(false)}
        onProfileUpdated={(next) => {
          setProfile(next);
          updateSessionUser({
            name: next.name,
            avatarUrl: next.avatarUrl ?? undefined,
          });
        }}
        onSignOut={signOut}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  workspace: { flex: 1, flexDirection: 'row' },
  mainPane: { flex: 1, minWidth: 0 },
  flex: { flex: 1 },
  convHeader: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
    paddingBottom: 10,
    paddingHorizontal: 14,
    paddingTop: 12,
  },
  convHeaderTop: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  convTitle: { fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  headerPlusBtn: {
    alignItems: 'center',
    borderRadius: 12,
    height: 34,
    justifyContent: 'center',
    width: 34,
  },
  searchBox: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
  },
  searchInput: { flex: 1, fontSize: 13, paddingVertical: 0 },
  sectionHeader: { paddingTop: 2 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  filterPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  filterText: { fontSize: 12, fontWeight: '700' },
  listContent: { gap: 4, padding: 10 },
  centered: {
    alignItems: 'center',
    flex: 1,
    gap: 8,
    justifyContent: 'center',
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptySub: { fontSize: 13, textAlign: 'center' },
  errorText: { fontSize: 13, textAlign: 'center' },
  retryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  menuBackdrop: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    flex: 1,
    justifyContent: 'center',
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
    fontWeight: '700',
    marginBottom: 6,
    paddingHorizontal: 6,
  },
  menuAction: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 11,
  },
  menuActionText: { fontSize: 14, fontWeight: '600' },
  offlineBanner: {
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  offlineText: { fontSize: 12, fontWeight: '600' },
});
