import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { memo, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Clipboard,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { Brand } from "@/constants/brand";
import { API_BASE_URL } from "@/constants/api";
import { useTheme } from "@/hooks/use-theme";
import { useNotifications } from "@/providers/notifications-provider";
import { createConversation } from "@/services/api/conversations.api";
import { getFriendshipRateLimitMessage } from "@/services/api/friendship-rate-limit";
import {
  acceptMutualRequest,
  cancelMutualRequest,
  getFriendshipStatus,
  getMutualFriends,
  sendMutualRequest,
  unmutualUser,
  type FriendshipStatus,
} from "@/services/api/friendships.api";
import { ApiError } from "@/services/api/client";
import { getPublicStatuses } from "@/services/api/statuses.api";
import { getMyProfile } from "@/services/api/users.api";
import {
  getMemoryCachedProfile,
  loadCachedProfile,
  runDeduped,
  saveCachedProfile,
} from "@/services/cache/offline-cache";
import type { Chat, PublicUser, StatusAuthor, UserProfile } from "@/types/chat";
import { AvatarBadge } from "./AvatarBadge";
import { StatusPanel } from "./StatusPanel";
import { StatusUserSearchModal } from "./StatusUserSearchModal";

type ProfilePanelProps = {
  currentUserId: string;
  /** User whose profile is being shown (== currentUserId for own profile). */
  viewedUserId: string;
  isOwnProfile: boolean;
  name: string;
  username: string;
  avatarUrl: string | null;
  chats: Chat[];
  isOffline: boolean;
  refreshKey?: number;
  /** Own profile only: opens the dedicated Settings page. */
  onEditProfile?: () => void;
  onOpenChatWithUser: (userId: string) => void;
  onOpenAuthorProfile?: (author: StatusAuthor) => void;
};

const MUTUAL_COUNT_PAGE_LIMIT = 50;
const MUTUAL_COUNT_MAX_PAGES = 20;

/** Total Mutual connections from the existing All Mutual API. Sums pages
 * (limit 50) until a short page or the last page, so the count is accurate
 * whether or not the server pagination total is present. */
async function fetchMutualCount(): Promise<number> {
  let total = 0;
  for (let page = 1; page <= MUTUAL_COUNT_MAX_PAGES; page += 1) {
    const res = await getMutualFriends(page, MUTUAL_COUNT_PAGE_LIMIT);
    total += res.items.length;
    if (res.items.length < MUTUAL_COUNT_PAGE_LIMIT) break;
    if (page >= res.pagination.totalPages) break;
  }
  return total;
}

function formatCount(value: number | null): string {
  return value === null ? "—" : String(value);
}

function ProfilePanelInner({
  currentUserId,
  viewedUserId,
  isOwnProfile,
  name,
  username,
  avatarUrl,
  chats,
  isOffline,
  refreshKey,
  onEditProfile,
  onOpenChatWithUser,
  onOpenAuthorProfile,
}: ProfilePanelProps) {
  const theme = useTheme();
  const router = useRouter();
  const { unreadCount: unreadNotificationCount } = useNotifications();
  const [searchOpen, setSearchOpen] = useState(false);
  // Owner-profile cache-first seed (RAM -> disk -> background refresh).
  // Only fills gaps left by the index-provided props (which are
  // themselves cache-seeded); a failed refresh never clears it and
  // never surfaces a raw error. RAM seed is lazy-initialized so the
  // cached profile is on screen at first paint, no effect setState.
  const [ownCachedProfile, setOwnCachedProfile] = useState<UserProfile | null>(
    () =>
      isOwnProfile && currentUserId
        ? getMemoryCachedProfile(currentUserId)
        : null
  );
  const shownUsername =
    username || (isOwnProfile ? ownCachedProfile?.username ?? "" : "");
  const shownName =
    isOwnProfile && !username ? ownCachedProfile?.name ?? name : name;
  const shownAvatarUrl =
    avatarUrl ?? (isOwnProfile ? ownCachedProfile?.avatarUrl ?? null : null);
  const fetchKey = `${viewedUserId}:${refreshKey ?? 0}`;
  const [postCountState, setPostCountState] = useState<{
    key: string;
    value: number | null;
  }>({ key: "", value: null });
  const [mutualCountState, setMutualCountState] = useState<{
    key: string;
    value: number | null;
  }>({ key: "", value: null });
  // Counts from a previous fetch key count as still loading for this key.
  const postCount = postCountState.key === fetchKey ? postCountState.value : null;
  // The All Mutual API is scoped to the logged-in user, so another user's
  // Mutual total cannot be fetched from it; it stays "—" (never a
  // fabricated number) on other users' profiles.
  const mutualCount = isOwnProfile
    ? mutualCountState.key === fetchKey
      ? mutualCountState.value
      : null
    : null;

  useEffect(() => {
    if (!viewedUserId) return;
    let cancelled = false;

    void runDeduped(
      `profile:postcount:${viewedUserId}:${refreshKey ?? 0}`,
      () =>
        getPublicStatuses({ userId: viewedUserId, page: 1, limit: 1 }).then(
          (res) => res.pagination.total
        )
    )
      .then((total) => {
        if (!cancelled) setPostCountState({ key: fetchKey, value: total });
      })
      .catch(() => {
        if (!cancelled) setPostCountState({ key: fetchKey, value: null });
      });

    if (isOwnProfile) {
      void runDeduped(
        `profile:mutualcount:${currentUserId}:${refreshKey ?? 0}`,
        fetchMutualCount
      )
        .then((total) => {
          if (!cancelled) setMutualCountState({ key: fetchKey, value: total });
        })
        .catch(() => {
          if (!cancelled) setMutualCountState({ key: fetchKey, value: null });
        });
    }

    return () => {
      cancelled = true;
    };
    // fetchKey is derived from viewedUserId + refreshKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewedUserId, currentUserId, isOwnProfile, refreshKey]);

  // Owner profile cache-first loading: immediately seed from RAM, then
  // disk (per-owner cache), then refresh from the backend in the
  // background (deduped with the home shell's identical request) and
  // save the fresh response back to the same cache. If the refresh
  // fails (offline/backend error), the cached profile stays on screen
  // silently — no technical error is ever shown. With no cache at all,
  // the props/fallbacks render a clean empty profile.
  useEffect(() => {
    if (!isOwnProfile || !currentUserId) return;
    let cancelled = false;

    void loadCachedProfile(currentUserId).then((cached) => {
      if (!cancelled && cached) {
        // Disk fills in only if RAM had nothing (RAM is never older
        // than disk, since every save/load populates it).
        setOwnCachedProfile((prev) => prev ?? cached);
      }
    });

    void runDeduped(`profile:me:${currentUserId}`, () => getMyProfile())
      .then((fresh) => {
        if (cancelled) return;
        void saveCachedProfile(currentUserId, fresh);
        setOwnCachedProfile(fresh);
      })
      .catch(() => {
        // Keep displaying cached data; never overwrite it with a
        // failed/incomplete response and never show the raw error.
      });

    return () => {
      cancelled = true;
    };
  }, [isOwnProfile, currentUserId, refreshKey]);

  // Relationship with the viewed user (other profiles only), via the
  // existing friendship-status API. Keyed by viewer+viewed so switching
  // users never shows a stale relationship.
  const relKey = `${currentUserId}:${viewedUserId}`;
  const [relState, setRelState] = useState<{
    key: string;
    entry: FriendshipStatus | null;
  }>({ key: "", entry: null });
  const [relActing, setRelActing] = useState(false);
  // Synchronous duplicate-tap guard (state alone lags a tick); mirrors
  // the Status post button's acting-ref pattern.
  const relActingRef = useRef(false);
  const relEntry = relState.key === relKey ? relState.entry : null;

  useEffect(() => {
    if (isOwnProfile || !viewedUserId || !currentUserId) return;
    let cancelled = false;
    void runDeduped(`friendship:profile:${relKey}`, () =>
      getFriendshipStatus(viewedUserId)
    )
      .then((entry) => {
        if (!cancelled) setRelState({ key: relKey, entry });
      })
      .catch(() => {
        // Mirror the per-post button: a failed status falls back to the
        // neutral "none" (Mutual) state instead of spinning forever.
        if (!cancelled) {
          setRelState({
            key: relKey,
            entry: {
              status: "none",
              isMutual: false,
              requestId: null,
            },
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOwnProfile, viewedUserId, currentUserId, relKey]);

  const applyRelationship = (entry: FriendshipStatus) =>
    setRelState({ key: relKey, entry });

  const handleRelationshipPress = () => {
    const entry = relEntry;
    if (!entry || relActingRef.current) return;
    // Exact snapshot for rollback (same pattern as the Status button).
    const prior = entry;

    const beginActing = () => {
      relActingRef.current = true;
      setRelActing(true);
    };
    const clearActing = () => {
      relActingRef.current = false;
      setRelActing(false);
    };
    const notifyError = (
      title: string,
      err: unknown,
      fallback: string,
      rateLimitAware = false
    ) => {
      let message = fallback;
      const status = err instanceof ApiError ? err.status : undefined;
      if (status === 429 && rateLimitAware) {
        message = getFriendshipRateLimitMessage(err) ?? fallback;
      } else if (status === 429) {
        message = fallback;
      } else if (
        err instanceof Error &&
        err.message &&
        !/Request failed \(\d+\)/.test(err.message)
      ) {
        message = err.message;
      }
      Alert.alert(title, message);
    };

    if (prior.status === "mutual") {
      // Confirmation preserved; the optimistic flip happens only after
      // the user confirms.
      beginActing();
      Alert.alert(
        "Unmutual",
        `Remove ${name} from your Mutual connections?`,
        [
          { text: "Cancel", style: "cancel", onPress: clearActing },
          {
            text: "Unmutual",
            style: "destructive",
            onPress: () => {
              void (async () => {
                try {
                  applyRelationship({
                    status: "none",
                    isMutual: false,
                    requestId: null,
                  });
                  try {
                    await unmutualUser(viewedUserId);
                    applyRelationship({
                      status: "none",
                      isMutual: false,
                      requestId: null,
                    });
                  } catch (err) {
                    applyRelationship(prior);
                    notifyError(
                      "Unmutual",
                      err,
                      "Could not unmutual. Please try again."
                    );
                  }
                } finally {
                  clearActing();
                }
              })();
            },
          },
        ]
      );
      return;
    }

    // Synchronous in-flight guard set before any await; the optimistic
    // label below changes immediately and the network call runs behind it.
    beginActing();
    void (async () => {
      try {
        if (prior.status === "pending_outgoing") {
          let requestId = prior.requestId;
          if (!requestId) {
            // Fallback only: obtain the exact id (or learn the request no
            // longer exists) instead of cancelling the wrong request.
            try {
              const fresh = await getFriendshipStatus(viewedUserId);
              if (fresh.status !== "pending_outgoing") {
                applyRelationship(fresh);
                return;
              }
              requestId = fresh.requestId;
            } catch (err) {
              notifyError(
                "Cancel Request",
                err,
                "Could not cancel request. Please try again."
              );
              return;
            }
            if (!requestId) {
              notifyError(
                "Cancel Request",
                null,
                "Could not cancel request. Please try again."
              );
              return;
            }
          }
          const cancelRequestId: string = requestId;
          applyRelationship({
            status: "none",
            isMutual: false,
            requestId: null,
          });
          try {
            await cancelMutualRequest(cancelRequestId);
            applyRelationship({
              status: "none",
              isMutual: false,
              requestId: null,
            });
          } catch (err) {
            applyRelationship({
              status: "pending_outgoing",
              isMutual: false,
              requestId: cancelRequestId,
            });
            notifyError(
              "Cancel Request",
              err,
              "Could not cancel request. Please try again."
            );
          }
          return;
        }

        if (prior.status === "pending_incoming") {
          let requestId = prior.requestId;
          if (!requestId) {
            try {
              const fresh = await getFriendshipStatus(viewedUserId);
              if (fresh.status !== "pending_incoming") {
                applyRelationship(fresh);
                return;
              }
              requestId = fresh.requestId;
            } catch (err) {
              notifyError(
                "Mutual",
                err,
                "Could not send mutual request. Please try again."
              );
              return;
            }
            if (!requestId) {
              notifyError(
                "Mutual",
                null,
                "Could not send mutual request. Please try again."
              );
              return;
            }
          }
          const acceptRequestId: string = requestId;
          applyRelationship({
            status: "mutual",
            isMutual: true,
            requestId: null,
          });
          try {
            await acceptMutualRequest(acceptRequestId);
            applyRelationship({
              status: "mutual",
              isMutual: true,
              requestId: null,
            });
          } catch (err) {
            applyRelationship(prior);
            notifyError(
              "Mutual",
              err,
              "Could not send mutual request. Please try again."
            );
          }
          return;
        }

        // "none": flip to Cancel Request immediately (the request id is
        // stored from the send response when it lands), then reconcile
        // with the backend result. No status refetch.
        applyRelationship({
          status: "pending_outgoing",
          isMutual: false,
          requestId: null,
        });
        try {
          const result = await sendMutualRequest(viewedUserId);
          applyRelationship(result);
        } catch (err) {
          applyRelationship(prior);
          notifyError(
            "Mutual",
            err,
            "Could not send mutual request. Please try again.",
            true
          );
        }
      } finally {
        clearActing();
      }
    })();
  };

  // Relationship button variants (other profiles). Colors mirror the
  // per-post friendship pill: primary for Mutual/Accept, neutral surface
  // for Cancel Request, dimmed text for Unmutual — borderless like the
  // other Profile actions.
  const relKind: "loading" | "mutual" | "cancel" | "unmutual" | "accept" =
    relEntry === null
      ? "loading"
      : relEntry.status === "mutual"
        ? "unmutual"
        : relEntry.status === "pending_outgoing"
          ? "cancel"
          : relEntry.status === "pending_incoming"
            ? "accept"
            : "mutual";
  const relLabel =
    relKind === "cancel"
      ? "Cancel Request"
      : relKind === "unmutual"
        ? "Unmutual"
        : relKind === "accept"
          ? "Accept"
          : "Mutual";
  const relIsPrimary = relKind === "mutual" || relKind === "accept";
  const relIconName =
    relKind === "cancel"
      ? ({ ios: "person.crop.circle.badge.xmark", android: "person_remove", web: "person_remove" } as const)
      : relKind === "unmutual"
        ? ({ ios: "person.crop.circle.badge.minus", android: "person_off", web: "person_off" } as const)
        : relKind === "accept"
          ? ({ ios: "checkmark", android: "check", web: "check" } as const)
          : ({ ios: "person.crop.circle.badge.plus", android: "person_add", web: "person_add" } as const);
  const relForeground = relIsPrimary
    ? theme.primaryForeground
    : relKind === "unmutual"
      ? theme.textSecondary
      : theme.text;
  const relDisabled = relKind === "loading" || relActing;

  // Same action as the Status page search: close the shared user-search
  // modal and open the existing author-posts results page.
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

  // Message (other profiles): existing create/open DM flow, guarded
  // against duplicate creation from repeated taps (same pattern as the
  // Mutual screen's openUserChat).
  const openingChatRef = useRef(false);
  const [openingChat, setOpeningChat] = useState(false);
  const handleMessagePress = () => {
    if (openingChatRef.current || !viewedUserId) return;
    openingChatRef.current = true;
    setOpeningChat(true);
    void (async () => {
      try {
        const { conversation } = await createConversation({
          participantId: viewedUserId,
        });
        router.push(`/(app)/chat/${conversation.id}` as never);
      } catch (err) {
        Alert.alert(
          "Message",
          err instanceof Error ? err.message : "Could not open chat. Please try again."
        );
      } finally {
        openingChatRef.current = false;
        setOpeningChat(false);
      }
    })();
  };

  const handleShareProfile = () => {
    const cleanUsername = shownUsername.trim().replace(/^@/, "");
    if (!cleanUsername) {
      Alert.alert("Share Profile", "Profile link is not available yet.");
      return;
    }
    // Existing website origin (API base without the /api suffix) plus the
    // webapp's existing @username link format (/?chat=@username, as used by
    // the web Status feed). There is no dedicated web profile route.
    const origin = API_BASE_URL.replace(/\/api\/?$/, "").replace(/\/+$/, "");
    const link = `${origin}/?chat=${encodeURIComponent(`@${cleanUsername}`)}`;
    try {
      Clipboard.setString(link);
      Alert.alert("Profile link copied", "Link copied to clipboard.");
    } catch {
      Alert.alert("Share Profile", "Could not copy the profile link.");
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      {/* Status-page header layout: search left, centered @username,
          notification bell right. Equal flex side spacers keep the
          username perfectly centered at any screen width. */}
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View style={styles.headerSide}>
          <Pressable
            accessibilityLabel="Search users"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setSearchOpen(true)}
          >
            <SymbolView
              name={{
                ios: "magnifyingglass",
                android: "search",
                web: "search",
              }}
              size={22}
              tintColor={theme.text}
            />
          </Pressable>
        </View>
        <Text
          numberOfLines={1}
          style={[styles.headerUsername, { color: theme.text }]}
        >
          {shownUsername ? `@${shownUsername.replace(/^@/, "")}` : "Profile"}
        </Text>
        <View style={styles.headerSideRight}>
          <Pressable
            accessibilityLabel={
              unreadNotificationCount > 0
                ? `Notifications, ${unreadNotificationCount > 99 ? "99+" : unreadNotificationCount} unread`
                : "Notifications"
            }
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.push("/notifications")}
          >
            <View style={styles.notificationBadgeWrap}>
              <SymbolView
                name={{
                  ios: "bell.fill",
                  android: "notifications",
                  web: "notifications",
                }}
                size={22}
                tintColor={theme.text}
              />
              {unreadNotificationCount > 0 ? (
                <View
                  style={[
                    styles.notificationBadge,
                    {
                      backgroundColor: Brand.colors.primary,
                      borderColor: theme.background,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.notificationBadgeText,
                      { color: Brand.colors.primaryForeground },
                    ]}
                  >
                    {unreadNotificationCount > 99
                      ? "99+"
                      : unreadNotificationCount}
                  </Text>
                </View>
              ) : null}
            </View>
          </Pressable>
        </View>
      </View>

      {/* Avatar left; name + counts right */}
      <View style={styles.infoSection}>
        <View style={styles.infoRow}>
          <AvatarBadge uri={shownAvatarUrl} name={shownName} size={64} />
          <View style={styles.infoRight}>
            <Text
              numberOfLines={1}
              style={[styles.displayName, { color: theme.text }]}
            >
              {shownName}
            </Text>
            <View style={styles.statsRow}>
              <View style={styles.stat}>
                <Text style={[styles.statValue, { color: theme.text }]}>
                  {formatCount(postCount)}
                </Text>
                <Text
                  style={[styles.statLabel, { color: theme.textSecondary }]}
                >
                  Posts
                </Text>
              </View>
              <Pressable
                accessibilityRole={isOwnProfile ? "button" : undefined}
                accessibilityLabel={isOwnProfile ? "All Mutual" : undefined}
                accessibilityState={
                  isOwnProfile ? { disabled: false } : undefined
                }
                disabled={!isOwnProfile}
                hitSlop={10}
                onPress={
                  isOwnProfile
                    ? () =>
                        router.push({
                          pathname: "/mutual",
                          params: { initialTab: "all", from: "profile" },
                        } as never)
                    : undefined
                }
                style={({ pressed }) => [
                  styles.stat,
                  isOwnProfile && pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.statValue, { color: theme.text }]}>
                  {formatCount(mutualCount)}
                </Text>
                <Text
                  style={[styles.statLabel, { color: theme.textSecondary }]}
                >
                  Mutual
                </Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.buttonsRow}>
          {isOwnProfile ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit Profile"
              onPress={onEditProfile}
              style={({ pressed }) => [
                styles.actionButton,
                { backgroundColor: theme.primary },
                pressed && styles.pressed,
              ]}
            >
              <SymbolView
                name={{ ios: "pencil", android: "edit", web: "edit" }}
                size={16}
                tintColor={theme.primaryForeground}
              />
              <Text
                style={[
                  styles.actionButtonText,
                  { color: theme.primaryForeground },
                ]}
              >
                Edit Profile
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={relLabel}
              accessibilityState={{ disabled: relDisabled }}
              disabled={relDisabled}
              onPress={handleRelationshipPress}
              style={({ pressed }) => [
                styles.actionButton,
                {
                  backgroundColor: relIsPrimary
                    ? theme.primary
                    : theme.backgroundElement,
                  opacity: relDisabled ? 0.6 : 1,
                },
                !relDisabled && pressed && styles.pressed,
              ]}
            >
              {relKind === "loading" ? (
                <ActivityIndicator size="small" color={theme.textSecondary} />
              ) : (
                <SymbolView
                  name={relIconName}
                  size={16}
                  tintColor={relForeground}
                />
              )}
              <Text
                style={[styles.actionButtonText, { color: relForeground }]}
              >
                {relLabel}
              </Text>
            </Pressable>
          )}
          {isOwnProfile ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share Profile"
              onPress={handleShareProfile}
              style={({ pressed }) => [
                styles.actionButton,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.pressed,
              ]}
            >
              <SymbolView
                name={{
                  ios: "square.and.arrow.up",
                  android: "share",
                  web: "share",
                }}
                size={16}
                tintColor={theme.text}
              />
              <Text style={[styles.actionButtonText, { color: theme.text }]}>
                Share Profile
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Message"
              accessibilityState={{ disabled: openingChat }}
              disabled={openingChat}
              onPress={handleMessagePress}
              style={({ pressed }) => [
                styles.actionButton,
                {
                  backgroundColor: theme.backgroundElement,
                  opacity: openingChat ? 0.6 : 1,
                },
                !openingChat && pressed && styles.pressed,
              ]}
            >
              <SymbolView
                name={{
                  ios: "bubble.left.and.bubble.right.fill",
                  android: "chat",
                  web: "chat",
                }}
                size={16}
                tintColor={theme.text}
              />
              <Text style={[styles.actionButtonText, { color: theme.text }]}>
                Message
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      <View
        style={[styles.divider, { borderBottomColor: theme.border }]}
      />

      {/* Only the viewed user's posts, via the existing Status UI in
          author-filter mode (per-author API query, not local filtering).
          Delete actions appear only on the viewer's own posts (existing
          StatusPanel behavior). */}
      {viewedUserId ? (
        <StatusPanel
          currentUserId={currentUserId}
          chats={chats}
          isOffline={isOffline}
          refreshKey={refreshKey}
          onOpenChatWithUser={onOpenChatWithUser}
          onOpenAuthorProfile={onOpenAuthorProfile}
          authorFilterUserIds={[viewedUserId]}
          hideFeedHeader
        />
      ) : (
        <View style={styles.centered}>
          <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
            Not signed in.
          </Text>
        </View>
      )}

      <StatusUserSearchModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenPosts={handleOpenUserPosts}
      />
    </View>
  );
}

// Memoized: the home shell keeps this pane mounted (hidden) after first
// visit, so unrelated shell updates must not re-render the profile.
export const ProfilePanel = memo(ProfilePanelInner);

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "center",
    paddingBottom: 10,
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  headerSide: {
    alignItems: "flex-start",
    flex: 1,
    justifyContent: "center",
  },
  headerSideRight: {
    alignItems: "flex-end",
    flex: 1,
  },
  notificationBadgeWrap: {
    position: "relative",
  },
  notificationBadge: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1.5,
    height: 18,
    justifyContent: "center",
    minWidth: 18,
    paddingHorizontal: 4,
    position: "absolute",
    right: -7,
    top: -6,
  },
  notificationBadgeText: {
    fontSize: 9,
    fontWeight: "700",
  },
  headerUsername: {
    fontSize: 17,
    fontWeight: "700",
    textAlign: "center",
  },
  infoSection: {
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  infoRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
  },
  infoRight: {
    flex: 1,
    gap: 8,
    minWidth: 0,
  },
  displayName: {
    fontSize: 18,
    fontWeight: "700",
  },
  statsRow: {
    flexDirection: "row",
    gap: 28,
  },
  stat: {
    gap: 1,
  },
  statValue: {
    fontSize: 16,
    fontWeight: "700",
  },
  statLabel: {
    fontSize: 12,
  },
  buttonsRow: {
    flexDirection: "row",
    gap: 10,
  },
  actionButton: {
    alignItems: "center",
    borderRadius: 12,
    flex: 1,
    flexDirection: "row",
    gap: 8,
    height: 42,
    justifyContent: "center",
  },
  actionButtonText: {
    fontSize: 14,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.8,
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  centered: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    padding: 24,
  },
  emptyText: {
    fontSize: 14,
    textAlign: "center",
  },
});
