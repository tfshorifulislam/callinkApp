import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { StatusMediaViewer } from "@/components/home/StatusMediaViewer";
import { StatusPanel } from "@/components/home/StatusPanel";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { ProfileInfo } from "@/components/profile/ProfileInfo";
import { ProfilePosts } from "@/components/profile/ProfilePosts";
import { ProfileTabs } from "@/components/profile/ProfileTabs";
import { useProfileRelationship } from "@/hooks/use-profile-relationship";
import { useTheme } from "@/hooks/use-theme";
import {
  getMemoryCachedProfile,
  getPostEditQuotaVersion,
  getProfileCacheVersion,
  loadCachedProfile,
  runDeduped,
  saveCachedProfile,
  setPostEditQuota,
  subscribeProfileUpdates,
} from "@/services/cache/offline-cache";
import {
  getProfilePostCount,
  initProfilePostCountFromProfile,
  subscribeProfilePostCount,
} from "@/services/cache/profile-post-count";
import { baseApi } from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";
import type {
  Chat,
  StatusAuthor,
  StatusItem,
  UserProfile,
} from "@/types/chat";

type ProfilePanelProps = {
  currentUserId: string;
  /** User whose profile is being shown (== currentUserId for own profile). */
  viewedUserId: string;
  isOwnProfile: boolean;
  name: string;
  username: string;
  avatarUrl: string | null;
  bio?: string;
  /** Profile owner's follower/following counts from the profile response. */
  followersCount?: number;
  followingCount?: number;
  /** Effective Verified Profile status from the owner's profile response. */
  isVerified?: boolean;
  chats: Chat[];
  isOffline: boolean;
  isPaneActive?: boolean;
  isProfileLoading?: boolean;
  isProfileUnavailable?: boolean;
  refreshKey?: number;
  /** Own profile only: opens the dedicated Settings page. */
  onEditProfile?: () => void;
  onOpenAuthorProfile?: (author: StatusAuthor | undefined) => void;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

function ProfilePanelInner({
  currentUserId,
  viewedUserId,
  isOwnProfile,
  name,
  username,
  avatarUrl,
  bio,
  followersCount: propFollowersCount,
  followingCount: propFollowingCount,
  isVerified,
  chats,
  isOffline,
  isPaneActive = true,
  isProfileLoading = false,
  isProfileUnavailable = false,
  refreshKey,
  onEditProfile,
  onOpenAuthorProfile,
  onScroll,
}: ProfilePanelProps) {
  const theme = useTheme();
  const dispatch = useAppDispatch();
  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(
    null,
  );
  const [profileTab, setProfileTab] = useState<"posts" | "reposts" | "saved">(
    "posts",
  );
  const [visitedTabs, setVisitedTabs] = useState<{
    reposts: boolean;
    saved: boolean;
  }>({ reposts: false, saved: false });
  const [prevViewedUserId, setPrevViewedUserId] = useState(viewedUserId);
  if (prevViewedUserId !== viewedUserId) {
    setPrevViewedUserId(viewedUserId);
    if (profileTab !== "posts") {
      setProfileTab("posts");
    }
    if (visitedTabs.reposts || visitedTabs.saved) {
      setVisitedTabs({ reposts: false, saved: false });
    }
  }
  const activeProfileTab =
    !isOwnProfile && profileTab === "saved" ? "posts" : profileTab;

  const handleSelectProfileTab = useCallback(
    (tab: "posts" | "reposts" | "saved") => {
      setProfileTab(tab);
    },
    [],
  );

  // Defer mounting heavy unvisited tab feeds (StatusPanel + FlatList + hooks)
  // until after the tab switch and underline spring start, so the first tap
  // responds immediately without blocking the JS thread.
  useEffect(() => {
    if (activeProfileTab !== "reposts" && activeProfileTab !== "saved") {
      return;
    }
    if (visitedTabs[activeProfileTab]) {
      return;
    }
    const targetTab = activeProfileTab;
    let cancelled = false;
    let raf2 = 0;
    const mount = () => {
      if (cancelled) return;
      setVisitedTabs((prev) =>
        prev[targetTab] ? prev : { ...prev, [targetTab]: true },
      );
    };
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(mount);
    });
    const fallbackTimer = setTimeout(mount, 80);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      clearTimeout(fallbackTimer);
    };
  }, [activeProfileTab, visitedTabs]);

  const [ownCachedProfile, setOwnCachedProfile] = useState<UserProfile | null>(
    () =>
      isOwnProfile && currentUserId
        ? getMemoryCachedProfile(currentUserId)
        : null,
  );
  const ownProfileKey = `${currentUserId}:${refreshKey ?? 0}`;
  const [ownProfileResolvedKey, setOwnProfileResolvedKey] = useState("");

  const shownUsername =
    username || (isOwnProfile ? (ownCachedProfile?.username ?? "") : "");
  const shownName =
    isOwnProfile && !username ? (ownCachedProfile?.name ?? name) : name;
  const shownIsVerified =
    isVerified ??
    (isOwnProfile ? ownCachedProfile?.isVerified : undefined) ??
    false;
  const shownAvatarUrl =
    avatarUrl ?? (isOwnProfile ? (ownCachedProfile?.avatarUrl ?? null) : null);
  const shownBio =
    bio ?? (isOwnProfile ? ownCachedProfile?.bio : undefined) ?? "";

  const {
    relKind,
    relLabel,
    relIsPrimary,
    relIconName,
    relForeground,
    relDisabled,
    relActing,
    followersCount: relFollowersCount,
    followingCount: relFollowingCount,
    handleRelationshipPress,
    openingChat,
    handleMessagePress,
  } = useProfileRelationship({
    currentUserId,
    viewedUserId,
    viewedUserName: name,
    isOwnProfile,
  });

  const rawFollowersCount =
    relFollowersCount ??
    (typeof propFollowersCount === "number" && Number.isFinite(propFollowersCount)
      ? propFollowersCount
      : isOwnProfile
        ? ownCachedProfile?.followersCount
        : undefined);
  const shownFollowersCount =
    typeof rawFollowersCount === "number" && Number.isFinite(rawFollowersCount)
      ? rawFollowersCount
      : null;

  const rawFollowingCount =
    relFollowingCount ??
    (typeof propFollowingCount === "number" && Number.isFinite(propFollowingCount)
      ? propFollowingCount
      : isOwnProfile
        ? ownCachedProfile?.followingCount
        : undefined);
  const shownFollowingCount =
    typeof rawFollowingCount === "number" && Number.isFinite(rawFollowingCount)
      ? rawFollowingCount
      : null;

  const subscribePostCount = useCallback(
    (onStoreChange: () => void) =>
      subscribeProfilePostCount(viewedUserId, () => onStoreChange()),
    [viewedUserId],
  );
  const getPostCountSnapshot = useCallback(
    () => getProfilePostCount(viewedUserId),
    [viewedUserId],
  );
  const postCount = useSyncExternalStore(
    subscribePostCount,
    getPostCountSnapshot,
    getPostCountSnapshot,
  );

  useEffect(() => {
    if (!isOwnProfile || !currentUserId) return;
    let cancelled = false;
    const versionAtStart = getProfileCacheVersion(currentUserId);
    const quotaVersionAtStart = getPostEditQuotaVersion(currentUserId);

    void loadCachedProfile(currentUserId).then((cached) => {
      if (
        !cancelled &&
        cached &&
        getProfileCacheVersion(currentUserId) === versionAtStart
      ) {
        setOwnCachedProfile((prev) => prev ?? cached);
      }
    });

    void runDeduped(`profile:me:${currentUserId}`, () =>
      dispatch(baseApi.endpoints.getMyProfile.initiate()).unwrap(),
    )
      .then((fresh) => {
        if (cancelled) return;
        initProfilePostCountFromProfile(currentUserId, fresh);
        if (fresh.postEditQuota) {
          setPostEditQuota(currentUserId, fresh.postEditQuota, {
            authoritative: false,
            expectedVersion: quotaVersionAtStart,
          });
        }
        if (getProfileCacheVersion(currentUserId) !== versionAtStart) {
          return;
        }
        void saveCachedProfile(currentUserId, fresh, { authoritative: false });
        setOwnCachedProfile(fresh);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setOwnProfileResolvedKey(ownProfileKey);
      });

    const unsubscribe = subscribeProfileUpdates(currentUserId, (updated) => {
      if (!cancelled) setOwnCachedProfile(updated);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isOwnProfile, currentUserId, ownProfileKey, dispatch]);

  const handleOpenMedia = useCallback((item: StatusItem) => {
    setMediaViewerItem(item);
  }, []);

  const showProfileSkeleton =
    isProfileLoading ||
    (isOwnProfile &&
      !ownCachedProfile &&
      !username &&
      ownProfileResolvedKey !== ownProfileKey);

  const relationshipProp = useMemo(
    () => ({
      kind: relKind,
      label: relLabel,
      isPrimary: relIsPrimary,
      iconName: relIconName,
      foreground: relForeground,
      disabled: relDisabled,
      acting: relActing,
      onPress: handleRelationshipPress,
      openingChat,
      onMessagePress: handleMessagePress,
    }),
    [
      relKind,
      relLabel,
      relIsPrimary,
      relIconName,
      relForeground,
      relDisabled,
      relActing,
      handleRelationshipPress,
      openingChat,
      handleMessagePress,
    ],
  );

  const profileHeaderWithTabs = useMemo(
    () => (
      <>
        <ProfileHeader username={shownUsername} />
        <ProfileInfo
          isOwnProfile={isOwnProfile}
          isLoading={showProfileSkeleton}
          name={shownName}
          username={shownUsername}
          userId={viewedUserId}
          avatarUrl={shownAvatarUrl}
          bio={shownBio}
          isVerified={shownIsVerified}
          postCount={postCount}
          followersCount={shownFollowersCount}
          followingCount={shownFollowingCount}
          onEditProfile={onEditProfile}
          relationship={relationshipProp}
        />
        <ProfileTabs
          activeTab={activeProfileTab}
          showSavedTab={isOwnProfile}
          onSelectTab={handleSelectProfileTab}
        />
      </>
    ),
    [
      shownUsername,
      isOwnProfile,
      showProfileSkeleton,
      shownName,
      viewedUserId,
      shownAvatarUrl,
      shownBio,
      shownIsVerified,
      postCount,
      shownFollowersCount,
      shownFollowingCount,
      onEditProfile,
      relationshipProp,
      activeProfileTab,
      handleSelectProfileTab,
    ],
  );

  if (isProfileUnavailable && !isOwnProfile) {
    return (
      <View style={[styles.screen, { backgroundColor: theme.background }]}>
        <ProfileHeader username="" />
        <View style={styles.unavailableContainer}>
          <Text style={[styles.unavailableTitle, { color: theme.text }]}>
            Profile unavailable
          </Text>
          <Text
            style={[styles.unavailableBody, { color: theme.textSecondary }]}
          >
            You can&apos;t view this profile because one of you has blocked the
            other.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={styles.tabsBody}>
        <View
          pointerEvents={activeProfileTab === "posts" ? "auto" : "none"}
          style={[
            styles.tabPane,
            activeProfileTab === "posts"
              ? styles.tabPaneVisible
              : styles.tabPaneHidden,
          ]}
        >
          <ProfilePosts
            currentUserId={currentUserId}
            viewedUserId={viewedUserId}
            chats={chats}
            isOffline={isOffline}
            isPaneActive={
              isPaneActive &&
              mediaViewerItem === null &&
              activeProfileTab === "posts"
            }
            refreshKey={refreshKey}
            headerElement={profileHeaderWithTabs}
            onOpenAuthorProfile={onOpenAuthorProfile}
            onOpenMedia={handleOpenMedia}
            onScroll={onScroll}
          />
        </View>

        {visitedTabs.reposts ? (
          <View
            pointerEvents={activeProfileTab === "reposts" ? "auto" : "none"}
            style={[
              styles.tabPane,
              activeProfileTab === "reposts"
                ? styles.tabPaneVisible
                : styles.tabPaneHidden,
            ]}
          >
            <StatusPanel
              currentUserId={currentUserId}
              chats={chats}
              isOffline={isOffline}
              isPaneActive={
                isPaneActive &&
                mediaViewerItem === null &&
                activeProfileTab === "reposts"
              }
              refreshKey={refreshKey}
              repostsMode
              repostsUserId={viewedUserId}
              hideFeedHeader
              listHeaderComponent={profileHeaderWithTabs}
              onOpenAuthorProfile={onOpenAuthorProfile}
              onOpenMedia={handleOpenMedia}
              onScroll={onScroll}
            />
          </View>
        ) : activeProfileTab === "reposts" ? (
          <View style={styles.tabPane}>
            {profileHeaderWithTabs}
            <ProfileTabSkeleton borderColor={theme.border} fillColor={theme.backgroundElement} />
          </View>
        ) : null}

        {isOwnProfile && visitedTabs.saved ? (
          <View
            pointerEvents={activeProfileTab === "saved" ? "auto" : "none"}
            style={[
              styles.tabPane,
              activeProfileTab === "saved"
                ? styles.tabPaneVisible
                : styles.tabPaneHidden,
            ]}
          >
            <StatusPanel
              currentUserId={currentUserId}
              chats={chats}
              isOffline={isOffline}
              isPaneActive={
                isPaneActive &&
                mediaViewerItem === null &&
                activeProfileTab === "saved"
              }
              refreshKey={refreshKey}
              savedMode
              hideFeedHeader
              listHeaderComponent={profileHeaderWithTabs}
              onOpenAuthorProfile={onOpenAuthorProfile}
              onOpenMedia={handleOpenMedia}
              onScroll={onScroll}
            />
          </View>
        ) : isOwnProfile && activeProfileTab === "saved" ? (
          <View style={styles.tabPane}>
            {profileHeaderWithTabs}
            <ProfileTabSkeleton borderColor={theme.border} fillColor={theme.backgroundElement} />
          </View>
        ) : null}
      </View>

      <StatusMediaViewer
        visible={mediaViewerItem !== null}
        item={mediaViewerItem as StatusItem}
        onClose={() => setMediaViewerItem(null)}
      />
    </View>
  );
}

export function ProfileTabSkeleton({
  borderColor,
  fillColor,
}: {
  borderColor: string;
  fillColor: string;
}) {
  return (
    <View style={styles.skeletonWrap} accessibilityElementsHidden>
      {[0, 1, 2].map((idx) => (
        <View
          key={idx}
          style={[styles.skeletonRow, { borderBottomColor: borderColor }]}
        >
          <View style={[styles.skeletonAvatar, { backgroundColor: fillColor }]} />
          <View style={styles.skeletonBody}>
            <View style={styles.skeletonMetaRow}>
              <View style={[styles.skeletonAuthor, { backgroundColor: fillColor }]} />
              <View style={[styles.skeletonTime, { backgroundColor: fillColor }]} />
            </View>
            <View style={[styles.skeletonLineLong, { backgroundColor: fillColor }]} />
            <View style={[styles.skeletonLineMed, { backgroundColor: fillColor }]} />
            <View style={styles.skeletonActionsRow}>
              <View style={[styles.skeletonAction, { backgroundColor: fillColor }]} />
              <View style={[styles.skeletonAction, { backgroundColor: fillColor }]} />
              <View style={[styles.skeletonAction, { backgroundColor: fillColor }]} />
              <View style={[styles.skeletonAction, { backgroundColor: fillColor }]} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

// Memoized: the home shell keeps this pane mounted (hidden) after first
// visit, so unrelated shell updates must not re-render the profile.
export const ProfilePanel = memo(ProfilePanelInner);

const styles = StyleSheet.create({
  screen: { flex: 1 },
  tabsBody: { flex: 1 },
  tabPane: { flex: 1 },
  tabPaneVisible: { display: "flex" },
  tabPaneHidden: { display: "none" },
  skeletonWrap: {
    flex: 1,
  },
  skeletonRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  skeletonAvatar: {
    borderRadius: 19,
    height: 38,
    width: 38,
  },
  skeletonBody: {
    flex: 1,
    gap: 6,
  },
  skeletonMetaRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    minHeight: 20,
  },
  skeletonAuthor: {
    borderRadius: 6,
    height: 13,
    width: 110,
  },
  skeletonTime: {
    borderRadius: 5,
    height: 11,
    width: 28,
  },
  skeletonLineLong: {
    borderRadius: 6,
    height: 13,
    width: "90%",
  },
  skeletonLineMed: {
    borderRadius: 6,
    height: 13,
    width: "62%",
  },
  skeletonActionsRow: {
    flexDirection: "row",
    gap: 20,
    marginTop: 4,
  },
  skeletonAction: {
    borderRadius: 7,
    height: 14,
    width: 28,
  },
  unavailableContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 8,
  },
  unavailableTitle: {
    fontSize: 17,
    fontWeight: "700",
    textAlign: "center",
  },
  unavailableBody: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },
});
