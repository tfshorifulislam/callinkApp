import { useRouter } from "expo-router";
import { memo, useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { StatusMediaViewer } from "@/components/home/StatusMediaViewer";
import { StatusUserSearchModal } from "@/components/home/StatusUserSearchModal";
import { ProfileHeader } from "@/components/profile/ProfileHeader";
import { ProfileInfo } from "@/components/profile/ProfileInfo";
import { ProfilePosts } from "@/components/profile/ProfilePosts";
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
import { baseApi } from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";
import type {
  Chat,
  PublicUser,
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
  /** Profile owner's accepted-Mutual total from the owner's profile response. */
  mutualCount?: number;
  /** Effective Verified Profile status from the owner's profile response. */
  isVerified?: boolean;
  chats: Chat[];
  isOffline: boolean;
  refreshKey?: number;
  /** Own profile only: opens the dedicated Settings page. */
  onEditProfile?: () => void;
  onOpenAuthorProfile?: (author: StatusAuthor | undefined) => void;
};

function ProfilePanelInner({
  currentUserId,
  viewedUserId,
  isOwnProfile,
  name,
  username,
  avatarUrl,
  bio,
  mutualCount,
  isVerified,
  chats,
  isOffline,
  refreshKey,
  onEditProfile,
  onOpenAuthorProfile,
}: ProfilePanelProps) {
  const theme = useTheme();
  const router = useRouter();
  const dispatch = useAppDispatch();
  const [searchOpen, setSearchOpen] = useState(false);
  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(
    null,
  );

  const [ownCachedProfile, setOwnCachedProfile] = useState<UserProfile | null>(
    () =>
      isOwnProfile && currentUserId
        ? getMemoryCachedProfile(currentUserId)
        : null,
  );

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

  const ownerMutualCount =
    typeof mutualCount === "number" && Number.isFinite(mutualCount)
      ? mutualCount
      : isOwnProfile
        ? ownCachedProfile?.mutualCount
        : undefined;
  const shownMutualCount =
    typeof ownerMutualCount === "number" && Number.isFinite(ownerMutualCount)
      ? ownerMutualCount
      : null;

  const fetchKey = `${viewedUserId}:${refreshKey ?? 0}`;
  const [postCountState, setPostCountState] = useState<{
    key: string;
    value: number | null;
  }>({ key: "", value: null });
  const postCount =
    postCountState.key === fetchKey ? postCountState.value : null;

  useEffect(() => {
    if (!viewedUserId) return;
    let cancelled = false;

    void runDeduped(`profile:postcount:${fetchKey}`, () =>
      dispatch(
        baseApi.endpoints.getPublicStatuses.initiate({
          userId: viewedUserId,
          page: 1,
          limit: 1,
        }),
      )
        .unwrap()
        .then((res) => res.pagination.total),
    )
      .then((total) => {
        if (!cancelled) setPostCountState({ key: fetchKey, value: total });
      })
      .catch(() => {
        if (!cancelled) setPostCountState({ key: fetchKey, value: null });
      });

    return () => {
      cancelled = true;
    };
  }, [dispatch, fetchKey, viewedUserId]);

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
      .catch(() => {});

    const unsubscribe = subscribeProfileUpdates(currentUserId, (updated) => {
      if (!cancelled) setOwnCachedProfile(updated);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isOwnProfile, currentUserId, refreshKey, dispatch]);

  const {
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
  } = useProfileRelationship({
    currentUserId,
    viewedUserId,
    viewedUserName: name,
    isOwnProfile,
  });

  const handleOpenMedia = useCallback((item: StatusItem) => {
    setMediaViewerItem(item);
  }, []);

  const handleOpenSearch = useCallback(() => {
    setSearchOpen(true);
  }, []);

  const handleOpenUserPosts = useCallback(
    (users: PublicUser[]) => {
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
    },
    [router],
  );

  const profileInfoHeader = (
    <ProfileInfo
      isOwnProfile={isOwnProfile}
      name={shownName}
      avatarUrl={shownAvatarUrl}
      bio={shownBio}
      isVerified={shownIsVerified}
      postCount={postCount}
      mutualCount={shownMutualCount}
      onEditProfile={onEditProfile}
      relationship={{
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
      }}
    />
  );

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <ProfileHeader
        username={shownUsername}
        onSearchPress={handleOpenSearch}
      />

      <ProfilePosts
        currentUserId={currentUserId}
        viewedUserId={viewedUserId}
        chats={chats}
        isOffline={isOffline}
        refreshKey={refreshKey}
        headerElement={profileInfoHeader}
        onOpenAuthorProfile={onOpenAuthorProfile}
        onOpenMedia={handleOpenMedia}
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
    </View>
  );
}

// Memoized: the home shell keeps this pane mounted (hidden) after first
// visit, so unrelated shell updates must not re-render the profile.
export const ProfilePanel = memo(ProfilePanelInner);

const styles = StyleSheet.create({
  screen: { flex: 1 },
});
