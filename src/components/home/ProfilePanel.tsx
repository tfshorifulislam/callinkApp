import { Bookmark, RefreshCw } from "lucide-react-native";
import { memo, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  Pressable,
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
  /** Profile owner's accepted-Mutual total from the owner's profile response. */
  mutualCount?: number;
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
  mutualCount,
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

  const showProfileSkeleton =
    isProfileLoading ||
    (isOwnProfile &&
      !ownCachedProfile &&
      !username &&
      ownProfileResolvedKey !== ownProfileKey);

  const profileInfoHeader = (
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

  const profileHeaderWithTabs = (
    <>
      {profileInfoHeader}
      {isOwnProfile ? (
        <View
          style={[
            styles.profileTabsRow,
            { borderBottomColor: theme.border },
          ]}
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Posts"
            accessibilityState={{ selected: profileTab === "posts" }}
            onPress={() => setProfileTab("posts")}
            style={[
              styles.profileTabBtn,
              profileTab === "posts" && {
                borderBottomColor: theme.primary,
              },
            ]}
          >
            <Text
              style={[
                styles.profileTabText,
                {
                  color:
                    profileTab === "posts" ? theme.text : theme.textSecondary,
                },
              ]}
            >
              Posts
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Reposts"
            accessibilityState={{ selected: profileTab === "reposts" }}
            onPress={() => setProfileTab("reposts")}
            style={[
              styles.profileTabBtn,
              profileTab === "reposts" && {
                borderBottomColor: theme.primary,
              },
            ]}
          >
            <RefreshCw
              size={14}
              color={
                profileTab === "reposts" ? theme.primary : theme.textSecondary
              }
              strokeWidth={2}
            />
            <Text
              style={[
                styles.profileTabText,
                {
                  color:
                    profileTab === "reposts" ? theme.text : theme.textSecondary,
                },
              ]}
            >
              Reposts
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityLabel="Saved"
            accessibilityState={{ selected: profileTab === "saved" }}
            onPress={() => setProfileTab("saved")}
            style={[
              styles.profileTabBtn,
              profileTab === "saved" && {
                borderBottomColor: theme.primary,
              },
            ]}
          >
            <Bookmark
              size={15}
              color={
                profileTab === "saved" ? theme.primary : theme.textSecondary
              }
              fill={profileTab === "saved" ? theme.primary : "none"}
              strokeWidth={2}
            />
            <Text
              style={[
                styles.profileTabText,
                {
                  color:
                    profileTab === "saved" ? theme.text : theme.textSecondary,
                },
              ]}
            >
              Saved
            </Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <ProfileHeader username={shownUsername} />

      {isOwnProfile && profileTab === "saved" ? (
        <StatusPanel
          currentUserId={currentUserId}
          chats={chats}
          isOffline={isOffline}
          isPaneActive={isPaneActive && mediaViewerItem === null}
          refreshKey={refreshKey}
          savedMode
          hideFeedHeader
          listHeaderComponent={profileHeaderWithTabs}
          onOpenAuthorProfile={onOpenAuthorProfile}
          onOpenMedia={handleOpenMedia}
          onScroll={onScroll}
        />
      ) : isOwnProfile && profileTab === "reposts" ? (
        <StatusPanel
          currentUserId={currentUserId}
          chats={chats}
          isOffline={isOffline}
          isPaneActive={isPaneActive && mediaViewerItem === null}
          refreshKey={refreshKey}
          repostsMode
          hideFeedHeader
          listHeaderComponent={profileHeaderWithTabs}
          onOpenAuthorProfile={onOpenAuthorProfile}
          onOpenMedia={handleOpenMedia}
          onScroll={onScroll}
        />
      ) : (
        <ProfilePosts
          currentUserId={currentUserId}
          viewedUserId={viewedUserId}
          chats={chats}
          isOffline={isOffline}
          isPaneActive={isPaneActive && mediaViewerItem === null}
          refreshKey={refreshKey}
          headerElement={profileHeaderWithTabs}
          onOpenAuthorProfile={onOpenAuthorProfile}
          onOpenMedia={handleOpenMedia}
          onScroll={onScroll}
        />
      )}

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
  profileTabsRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
  },
  profileTabBtn: {
    alignItems: "center",
    borderBottomColor: "transparent",
    borderBottomWidth: 2,
    flex: 1,
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
    paddingVertical: 12,
  },
  profileTabText: {
    fontSize: 14,
    fontWeight: "600",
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
