import { useCallback, useEffect, useState } from "react";

import { useAuth } from "@/providers/auth-provider";
import {
  getMemoryCachedProfile,
  getProfileCacheVersion,
  saveCachedProfile,
} from "@/services/cache/offline-cache";
import {
  baseApi,
  useGetMyProfileQuery,
  useUpdateMyProfileMutation,
  useUpdateMySettingsMutation,
} from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";
import { setProfile as setProfileAction } from "@/store/slices/userSlice";
import type { UserPrivacySettings, UserProfile } from "@/types/chat";

const DEFAULT_SETTINGS: UserPrivacySettings = {
  showLastSeen: true,
  showOnlineStatus: true,
  showReadReceipts: true,
  soundsEnabled: true,
  desktopNotifications: true,
  previewText: true,
};

/**
 * Shared profile and privacy/notification settings state + RTK Query mutations
 * used across the nested Edit Profile and Settings sub-screens.
 */
export function useMySettings() {
  const { session, updateSessionUser } = useAuth();
  const dispatch = useAppDispatch();
  const userId = session?.user.id ?? "";

  const [profile, setProfile] = useState<UserProfile | null>(() =>
    userId ? getMemoryCachedProfile(userId) : null,
  );
  const [settings, setSettings] = useState<UserPrivacySettings>(
    profile?.settings ?? DEFAULT_SETTINGS,
  );

  const { data: myProfileData, refetch: refetchProfile } = useGetMyProfileQuery(
    undefined,
    {
      skip: !userId,
    },
  );
  const [updateMyProfileMutation] = useUpdateMyProfileMutation();
  const [updateMySettingsMutation] = useUpdateMySettingsMutation();

  const handleProfileUpdated = useCallback(
    (next: UserProfile) => {
      setProfile(next);
      if (userId) {
        void saveCachedProfile(userId, next);
      }
      dispatch(setProfileAction(next));
      dispatch(
        baseApi.util.updateQueryData("getMyProfile", undefined, () => next),
      );
      updateSessionUser({
        name: next.name,
        avatarUrl: next.avatarUrl ?? undefined,
      });
    },
    [dispatch, updateSessionUser, userId],
  );

  useEffect(() => {
    if (!myProfileData || !userId) return;
    const versionAtStart = getProfileCacheVersion(userId);
    if (getProfileCacheVersion(userId) !== versionAtStart) return;
    setTimeout(() => {
      setProfile(myProfileData);
      if (myProfileData.settings) {
        setSettings(myProfileData.settings);
      }
    }, 0);
    void saveCachedProfile(userId, myProfileData, { authoritative: false });
  }, [myProfileData, userId]);

  const handleToggleSetting = useCallback(
    async (key: keyof UserPrivacySettings, val: boolean) => {
      const previous = settings;
      const next = { ...previous, [key]: val };
      setSettings(next);
      try {
        const saved = await updateMySettingsMutation({ [key]: val }).unwrap();
        setSettings(saved);
        if (profile) {
          handleProfileUpdated({ ...profile, settings: saved });
        }
      } catch {
        setSettings(previous);
      }
    },
    [handleProfileUpdated, profile, settings, updateMySettingsMutation],
  );

  return {
    userId,
    profile,
    settings,
    handleProfileUpdated,
    handleToggleSetting,
    refetchProfile,
    updateMyProfileMutation,
  };
}
