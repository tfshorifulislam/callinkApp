import * as ImagePicker from 'expo-image-picker';
import { SymbolView } from 'expo-symbols';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AvatarBadge } from '@/components/shared/avatars/AvatarBadge';
import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';
import { useE2ee } from '@/providers/e2ee-provider';
import { useThemePreference } from '@/providers/theme-preference-provider';
import { uploadProfileAvatar } from '@/services/api/users.api';
import {
  baseApi,
  useGetContactsQuery,
  useGetMyProfileQuery,
  useUpdateMyProfileMutation,
  useUpdateMySettingsMutation,
} from '@/store/api/baseApi';
import { useAppDispatch } from '@/store/hooks';
import { setProfile as setProfileAction } from '@/store/slices/userSlice';
import {
  MAX_SHARED_CACHE_BYTES,
  clearAllAppCaches,
  getCacheDiagnostics,
  getMemoryCachedProfile,
  getProfileCacheVersion,
  saveCachedProfile,
} from '@/services/cache/offline-cache';
import {
  getRingtoneMode,
  setRingtoneMode as persistRingtoneMode,
  type RingtoneMode,
} from '@/services/calls/call-ringtone';
import {
  canDrawOverlays,
  canUseFullScreenIntent,
  openFullScreenIntentSettings,
  openOverlaySettings,
  syncNativeCallRuntimeConfig,
} from '@/services/calls/native-call-service';
import type {
  PublicUser,
  UserPrivacySettings,
  UserProfile,
} from '@/types/chat';

const BIO_MAX_LENGTH = 200;
const IS_ANDROID_14_PLUS =
  Platform.OS === 'android' &&
  typeof Platform.Version === 'number' &&
  Platform.Version >= 34;
const IS_ANDROID_OVERLAY_SUPPORTED =
  Platform.OS === 'android' &&
  (typeof Platform.Version !== 'number' || Platform.Version < 35);

function formatSafetyNumber(raw: string): string {
  const digits = raw.replace(/\s+/g, '');
  const groups = digits.match(/.{1,5}/g);
  return groups ? groups.join(' ') : raw;
}

function formatCacheMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  const rounded = mb >= 100 ? String(Math.round(mb)) : String(Math.round(mb * 10) / 10);
  return `${rounded} MB`;
}

function SectionHeader({
  title,
  name,
  right,
}: {
  title: string;
  name: ComponentProps<typeof SymbolView>['name'];
  right?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.sectionHeaderRow}>
      <View style={styles.sectionTitleRow}>
        <View
          style={[
            styles.sectionIconWrap,
            { backgroundColor: Brand.colors.primary },
          ]}>
          <SymbolView
            name={name}
            size={14}
            tintColor={Brand.colors.primaryForeground}
          />
        </View>
        <Text style={[styles.sectionTitleText, { color: theme.text }]}>
          {title}
        </Text>
      </View>
      {right ?? null}
    </View>
  );
}

export default function SettingsScreen() {
  const theme = useTheme();
  const themePref = useThemePreference();
  const router = useRouter();
  const { session, signOut, updateSessionUser } = useAuth();
  const dispatch = useAppDispatch();
  const userId = session?.user.id ?? '';
  const {
    deviceId: currentDeviceId,
    devices,
    refreshDevices,
    revokeDevice,
    computeSafetyNumber,
  } = useE2ee();

  // Own profile — seeded from RAM cache when available, refreshed from
  // the API on mount, and synced back to the shared cache on updates.
  const [profile, setProfile] = useState<UserProfile | null>(() =>
    userId ? getMemoryCachedProfile(userId) : null
  );
  const bioDirtyRef = useRef(false);

  const goBack = useCallback(() => {
    router.back();
  }, [router]);

  const handleProfileUpdated = (next: UserProfile) => {
    setProfile(next);
    if (userId) {
      void saveCachedProfile(userId, next);
    }
    dispatch(setProfileAction(next));
    dispatch(
      baseApi.util.updateQueryData('getMyProfile', undefined, () => next)
    );
    updateSessionUser({
      name: next.name,
      avatarUrl: next.avatarUrl ?? undefined,
    });
  };

  const [name, setName] = useState(profile?.name ?? '');
  const [username, setUsername] = useState(profile?.username ?? '');
  const [bio, setBio] = useState(profile?.bio ?? '');
  const [settings, setSettings] = useState<UserPrivacySettings>(
    profile?.settings ?? {
      showLastSeen: true,
      showOnlineStatus: true,
      showReadReceipts: true,
      soundsEnabled: true,
      desktopNotifications: true,
      previewText: true,
    }
  );
  const [saving, setSaving] = useState(false);
  // Incoming-call ringtone loudness (device-local, persisted by the
  // ringtone service; Normal respects silent mode, Loud plays at
  // full volume through it and vibrates).
  const [ringtoneMode, setRingtoneModeState] = useState<RingtoneMode>('normal');
  const [fullScreenCallAllowed, setFullScreenCallAllowed] = useState(true);
  const [overlayCallAllowed, setOverlayCallAllowed] = useState(false);

  // RTK Query: own profile (reactive, cached — replaces getMyProfile())
  const {
    data: myProfileData,
  } = useGetMyProfileQuery(undefined, { skip: !userId });
  // RTK Query: contacts list (replaces getContacts())
  const {
    data: contactsData,
  } = useGetContactsQuery(undefined, { skip: !userId });
  // RTK Query mutations: profile + settings updates
  const [updateMyProfileMutation] = useUpdateMyProfileMutation();
  const [updateMySettingsMutation] = useUpdateMySettingsMutation();

  useEffect(() => {
    let cancelled = false;
    void getRingtoneMode()
      .then((mode) => {
        if (!cancelled) {
          setRingtoneModeState(mode);
          void syncNativeCallRuntimeConfig({ ringtoneMode: mode });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!IS_ANDROID_14_PLUS && !IS_ANDROID_OVERLAY_SUPPORTED) return;
    let active = true;
    const checkCallPermissions = () => {
      if (IS_ANDROID_14_PLUS) {
        void canUseFullScreenIntent()
          .then((allowed) => {
            if (active) setFullScreenCallAllowed(allowed);
          })
          .catch(() => {});
      }
      if (IS_ANDROID_OVERLAY_SUPPORTED) {
        void canDrawOverlays()
          .then((allowed) => {
            if (active) setOverlayCallAllowed(allowed);
          })
          .catch(() => {});
      }
    };
    checkCallPermissions();
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') checkCallPermissions();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);
  const [pickedAvatar, setPickedAvatar] = useState<{
    uri: string;
    fileName?: string;
    mimeType?: string;
  } | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarProgress, setAvatarProgress] = useState(0);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [revokingDeviceId, setRevokingDeviceId] = useState<number | null>(null);
  const [contacts, setContacts] = useState<PublicUser[]>([]);
  const [selectedContact, setSelectedContact] = useState<PublicUser | null>(null);
  const [safetyNumber, setSafetyNumber] = useState<string | null>(null);
  const [safetyLoading, setSafetyLoading] = useState(false);

  // Storage & Cache: actual on-disk usage from cache diagnostics
  // (expo-file-system file sizes), against the shared 500 MB budget.
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [cacheCapacityBytes, setCacheCapacityBytes] = useState(
    MAX_SHARED_CACHE_BYTES
  );
  const [clearingCache, setClearingCache] = useState(false);

  const refreshCacheUsage = useCallback(async () => {
    try {
      const diagnostics = await getCacheDiagnostics();
      setCacheBytes(diagnostics.totalCacheSizeBytes);
      setCacheCapacityBytes(diagnostics.maxCacheSizeBytes);
    } catch {
      // Keep the last known usage; the next mount retries.
    }
  }, []);

  useEffect(() => {
    void getCacheDiagnostics()
      .then((diagnostics) => {
        setCacheBytes(diagnostics.totalCacheSizeBytes);
        setCacheCapacityBytes(diagnostics.maxCacheSizeBytes);
      })
      .catch(() => {
        // Keep the last known usage; the next mount retries.
      });
  }, []);

  const cachePercent =
    cacheBytes === null || cacheCapacityBytes <= 0
      ? 0
      : Math.min(100, Math.max(0, (cacheBytes / cacheCapacityBytes) * 100));

  const handleClearCache = () => {
    if (clearingCache) return;
    Alert.alert(
      'Clear cache?',
      'All offline cached data (messages, media, and profiles) will be deleted. Your account, login, and settings are not affected. Cached content will download again when needed.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear Cache',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setClearingCache(true);
              try {
                await clearAllAppCaches();
              } catch (err) {
                Alert.alert(
                  'Clear cache failed',
                  err instanceof Error
                    ? err.message
                    : 'Some cached data could not be cleared.'
                );
              } finally {
                setClearingCache(false);
                await refreshCacheUsage();
              }
            })();
          },
        },
      ]
    );
  };

  // Mount init: devices refresh only. Profile + contacts come from RTK Query.
  useEffect(() => {
    void refreshDevices().catch(() => {});
  }, [userId, refreshDevices]);

  // Sync RTK Query own-profile data into local state + offline cache.
  useEffect(() => {
    if (!myProfileData || !userId) return;
    const versionAtStart = getProfileCacheVersion(userId);
    if (getProfileCacheVersion(userId) !== versionAtStart) return;
    setTimeout(() => setProfile(myProfileData), 0);
    void saveCachedProfile(userId, myProfileData, { authoritative: false });
    if (!bioDirtyRef.current) {
      setTimeout(() => setBio(myProfileData.bio || ''), 0);
    }
  }, [myProfileData, userId]);

  // Sync RTK Query contacts into local state.
  useEffect(() => {
    if (contactsData) setTimeout(() => setContacts(contactsData), 0);
  }, [contactsData]);

  // Sync form fields once when the profile first becomes available
  // (the RAM seed already feeds the initializers; this covers the
  // disk/API arrival when memory was empty).
  const [syncedProfileId, setSyncedProfileId] = useState('');
  if (profile && syncedProfileId !== profile.id) {
    setSyncedProfileId(profile.id);
    setName(profile.name);
    setUsername(profile.username);
    setBio(profile.bio || '');
    if (profile.settings) {
      setSettings(profile.settings);
    }
  }

  const handleRefreshDevices = async () => {
    setDevicesLoading(true);
    try {
      await refreshDevices();
    } catch (err) {
      Alert.alert(
        'Refresh failed',
        err instanceof Error ? err.message : 'Could not load linked devices.'
      );
    } finally {
      setDevicesLoading(false);
    }
  };

  const handleConfirmRevokeDevice = (targetId: number, label: string) => {
    const isSelf = targetId === currentDeviceId;
    Alert.alert(
      'Revoke Device',
      isSelf
        ? `Revoke "${label}" (this device)? A new encryption identity will be generated for this device.`
        : `Revoke "${label}"? It will no longer be able to decrypt new messages.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Revoke',
          style: 'destructive',
          onPress: () => {
            setRevokingDeviceId(targetId);
            void revokeDevice(targetId)
              .catch((err) => {
                Alert.alert(
                  'Revocation failed',
                  err instanceof Error ? err.message : 'Could not revoke device.'
                );
              })
              .finally(() => setRevokingDeviceId(null));
          },
        },
      ]
    );
  };

  const handleInspectSafetyNumber = async (contact: PublicUser) => {
    setSelectedContact(contact);
    setSafetyNumber(null);
    setSafetyLoading(true);
    try {
      const code = await computeSafetyNumber(contact.id);
      setSafetyNumber(code);
    } catch {
      setSafetyNumber(null);
    } finally {
      setSafetyLoading(false);
    }
  };

  const handlePickAvatar = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        'Permission required',
        'Please allow photo library access to choose a profile photo.'
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setPickedAvatar({
      uri: asset.uri,
      fileName: asset.fileName ?? `avatar-${Date.now()}.jpg`,
      mimeType: asset.mimeType ?? 'image/jpeg',
    });
  };

  const handleUploadAvatar = async () => {
    if (!pickedAvatar || avatarBusy) return;
    setAvatarBusy(true);
    setAvatarProgress(5);
    try {
      const updated = await uploadProfileAvatar(pickedAvatar, (pct) =>
        setAvatarProgress(pct)
      );
      handleProfileUpdated(updated);
      setPickedAvatar(null);
      setAvatarProgress(0);
    } catch (err) {
      Alert.alert(
        'Avatar upload failed',
        err instanceof Error ? err.message : 'Could not upload profile photo.'
      );
    } finally {
      setAvatarBusy(false);
      setAvatarProgress(0);
    }
  };

  const handleRemoveAvatar = () => {
    if (!profile?.avatarUrl || avatarBusy) return;
    Alert.alert('Remove profile photo?', 'Your avatar will revert to your initials.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          setAvatarBusy(true);
          void updateMyProfileMutation({ avatarUrl: null })
            .unwrap()
            .then((updated) => {
              handleProfileUpdated(updated);
            })
            .catch((err) => {
              Alert.alert(
                'Remove failed',
                err instanceof Error ? err.message : 'Could not remove profile photo.'
              );
            })
            .finally(() => setAvatarBusy(false));
        },
      },
    ]);
  };

  const handleBioChange = (text: string) => {
    bioDirtyRef.current = true;
    setBio(
      text.length > BIO_MAX_LENGTH && text.length >= bio.length
        ? text.slice(0, BIO_MAX_LENGTH)
        : text
    );
  };

  const handleSaveProfile = async () => {
    const trimmedName = name.trim();
    const trimmedUsername = username.trim().replace(/^@+/, '');
    const trimmedBio = bio.trim();
    if (!trimmedName || !trimmedUsername || saving) return;
    if (trimmedBio.length > BIO_MAX_LENGTH) {
      Alert.alert(
        'Invalid bio',
        `Bio must be ${BIO_MAX_LENGTH} characters or less.`
      );
      return;
    }
    setSaving(true);
    try {
      const updated = await updateMyProfileMutation({
        name: trimmedName,
        username: trimmedUsername,
        bio: trimmedBio,
      }).unwrap();
      bioDirtyRef.current = false;
      setBio(updated.bio || '');
      handleProfileUpdated(updated);
      Alert.alert('Saved', 'Your profile has been updated.');
    } catch (err) {
      Alert.alert(
        'Update failed',
        err instanceof Error ? err.message : 'Could not update profile.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSetting = async (key: keyof UserPrivacySettings, val: boolean) => {
    const next = { ...settings, [key]: val };
    setSettings(next);
    try {
      const saved = await updateMySettingsMutation({ [key]: val }).unwrap();
      setSettings(saved);
      if (profile) {
        handleProfileUpdated({ ...profile, settings: saved });
      }
    } catch {
      setSettings(settings);
    }
  };

  // Guard the Safety Number list against malformed API payloads: rendering
  // must never dereference a non-array, null entries, or missing/duplicate
  // ids (used as keys) — that throws during render at the chip Pressable.
  const seenContactIds = new Set<string>();
  const safetyContacts = (Array.isArray(contacts) ? contacts : []).filter(
    (c) => {
      if (!c?.id || seenContactIds.has(c.id)) return false;
      seenContactIds.add(c.id);
      return true;
    }
  );

  return (
    <SafeAreaView
      edges={['top', 'bottom']}
      style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <Pressable
          accessibilityLabel="Go back"
          accessibilityRole="button"
          hitSlop={8}
          onPress={goBack}
          style={[
            styles.backButton,
            { backgroundColor: theme.backgroundElement, borderColor: theme.border },
          ]}>
          <SymbolView
            name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }}
            size={18}
            tintColor={theme.text}
          />
        </Pressable>
        <Text style={[styles.title, { color: theme.text }]}>Profile & Settings</Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.body}>
          <View style={styles.section}>
            <SectionHeader
              title="Profile"
              name={{
                ios: 'person.crop.circle.fill',
                android: 'person',
                web: 'person',
              }}
            />
            <View style={styles.avatarSection}>
              <AvatarBadge
                uri={pickedAvatar?.uri ?? profile?.avatarUrl ?? null}
                name={profile?.name || name || 'QMeet'}
                size={84}
              />

              {avatarBusy && avatarProgress > 0 ? (
                <View style={[styles.avatarProgressTrack, { backgroundColor: theme.backgroundElement }]}>
                  <View
                    style={[
                      styles.avatarProgressFill,
                      { width: `${avatarProgress}%`, backgroundColor: Brand.colors.primary },
                    ]}
                  />
                </View>
              ) : null}

              <View style={styles.avatarActions}>
                {pickedAvatar ? (
                  <>
                    <Pressable
                      disabled={avatarBusy}
                      onPress={() => void handleUploadAvatar()}
                      style={[
                        styles.avatarBtn,
                        { backgroundColor: Brand.colors.primary, opacity: avatarBusy ? 0.6 : 1 },
                      ]}>
                      {avatarBusy ? (
                        <ActivityIndicator color={Brand.colors.primaryForeground} size="small" />
                      ) : (
                        <Text style={styles.avatarBtnPrimaryText}>Save Photo</Text>
                      )}
                    </Pressable>
                    <Pressable
                      disabled={avatarBusy}
                      onPress={() => setPickedAvatar(null)}
                      style={[
                        styles.avatarBtn,
                        { backgroundColor: theme.backgroundElement, borderColor: theme.border, borderWidth: 1 },
                      ]}>
                      <Text style={[styles.avatarBtnText, { color: theme.text }]}>Cancel</Text>
                    </Pressable>
                  </>
                ) : (
                  <>
                    <Pressable
                      disabled={avatarBusy}
                      onPress={() => void handlePickAvatar()}
                      style={[
                        styles.avatarBtn,
                        { backgroundColor: theme.backgroundElement, borderColor: theme.border, borderWidth: 1 },
                      ]}>
                      <Text style={[styles.avatarBtnText, { color: theme.text }]}>
                        {profile?.avatarUrl ? 'Change Photo' : 'Add Photo'}
                      </Text>
                    </Pressable>
                    {profile?.avatarUrl ? (
                      <Pressable
                        disabled={avatarBusy}
                        onPress={handleRemoveAvatar}
                        style={[
                          styles.avatarBtn,
                          { backgroundColor: theme.backgroundElement, borderColor: theme.border, borderWidth: 1 },
                        ]}>
                        <Text style={[styles.avatarBtnText, { color: theme.error }]}>
                          Remove
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
              </View>
            </View>

            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Display name"
              placeholderTextColor={theme.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            <TextInput
              value={username}
              onChangeText={setUsername}
              placeholder="Username"
              autoCapitalize="none"
              placeholderTextColor={theme.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  color: theme.text,
                },
              ]}
            />
            <View style={styles.bioFieldWrap}>
              <TextInput
                value={bio}
                onChangeText={handleBioChange}
                placeholder="Bio"
                placeholderTextColor={theme.textSecondary}
                multiline
                maxLength={BIO_MAX_LENGTH}
                textAlignVertical="top"
                accessibilityLabel="Bio"
                style={[
                  styles.input,
                  styles.bioInput,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    color: theme.text,
                  },
                ]}
              />
              <Text
                style={[
                  styles.bioCounter,
                  {
                    color:
                      bio.length > BIO_MAX_LENGTH
                        ? theme.error
                        : theme.textSecondary,
                  },
                ]}>
                {bio.length}/{BIO_MAX_LENGTH}
              </Text>
            </View>
            <Pressable
              disabled={saving}
              onPress={() => void handleSaveProfile()}
              style={[
                styles.saveBtn,
                { backgroundColor: Brand.colors.primary, opacity: saving ? 0.6 : 1 },
              ]}>
              <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save Profile'}</Text>
            </Pressable>

          </View>

          <View style={styles.section}>
            <SectionHeader
              title="Appearance"
              name={{
                ios: 'paintpalette.fill',
                android: 'palette',
                web: 'palette',
              }}
            />
            <View style={styles.themeRow}>
              {(['system', 'light', 'dark'] as const).map((mode) => {
                const active = themePref?.preference === mode;
                return (
                  <Pressable
                    key={mode}
                    onPress={() => themePref?.setPreference(mode)}
                    style={[
                      styles.themePill,
                      {
                        backgroundColor: active
                          ? Brand.colors.primary
                          : theme.backgroundElement,
                      },
                    ]}>
                    <Text
                      style={{
                        color: active ? Brand.colors.primaryForeground : theme.text,
                        fontSize: 12,
                        fontWeight: '700',
                        textTransform: 'capitalize',
                      }}>
                      {mode}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

          </View>

          <View style={styles.section}>
            <SectionHeader
              title="Privacy & Notifications"
              name={{ ios: 'lock.fill', android: 'lock', web: 'lock' }}
            />
            {(
              [
                ['showOnlineStatus', 'Show online status'],
                ['showLastSeen', 'Show last seen'],
                ['showReadReceipts', 'Read receipts'],
                ['soundsEnabled', 'Notification sounds'],
              ] as const
            ).map(([key, label], index, arr) => (
              <View
                key={key}
                style={[
                  styles.switchRow,
                  { borderColor: theme.border },
                  index === arr.length - 1 && styles.switchRowLast,
                ]}>
                <Text style={[styles.switchLabel, { color: theme.text }]}>{label}</Text>
                <Switch
                  value={settings[key]}
                  onValueChange={(val) => void handleToggleSetting(key, val)}
                  trackColor={{ true: Brand.colors.primary, false: theme.border }}
                />
              </View>
            ))}
            <View
              style={[
                styles.switchRow,
                !IS_ANDROID_14_PLUS &&
                  !IS_ANDROID_OVERLAY_SUPPORTED &&
                  styles.switchRowLast,
                { borderColor: theme.border },
              ]}>
              <Text style={[styles.switchLabel, { color: theme.text }]}>
                Call ringtone
              </Text>
              <View style={styles.themeRow}>
                {(
                  [
                    ['normal', 'Normal'],
                    ['loud', 'Loud'],
                  ] as [RingtoneMode, string][]
                ).map(([mode, label]) => {
                  const active = ringtoneMode === mode;
                  return (
                    <Pressable
                      key={mode}
                      accessibilityRole="button"
                      accessibilityLabel={`${label} call ringtone`}
                      onPress={() => {
                        setRingtoneModeState(mode);
                        persistRingtoneMode(mode);
                        void syncNativeCallRuntimeConfig({ ringtoneMode: mode });
                      }}
                      style={[
                        styles.themePill,
                        {
                          backgroundColor: active
                            ? Brand.colors.primary
                            : theme.backgroundElement,
                        },
                      ]}>
                      <Text
                        style={{
                          color: active
                            ? Brand.colors.primaryForeground
                            : theme.text,
                          fontSize: 12,
                          fontWeight: '700',
                        }}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            {IS_ANDROID_14_PLUS ? (
              <View
                style={[
                  styles.switchRow,
                  !IS_ANDROID_OVERLAY_SUPPORTED && styles.switchRowLast,
                  { borderColor: theme.border },
                ]}>
                <View style={styles.deviceInfo}>
                  <Text style={[styles.switchLabel, { color: theme.text }]}>
                    Full-screen incoming calls
                  </Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 11 }}>
                    Allow incoming calls to appear over your lock screen
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Manage full-screen incoming call permission"
                  onPress={() => void openFullScreenIntentSettings()}
                  style={[
                    styles.themePill,
                    {
                      backgroundColor: fullScreenCallAllowed
                        ? theme.backgroundElement
                        : Brand.colors.primary,
                    },
                  ]}>
                  <Text
                    style={{
                      color: fullScreenCallAllowed
                        ? theme.text
                        : Brand.colors.primaryForeground,
                      fontSize: 12,
                      fontWeight: '700',
                    }}>
                    {fullScreenCallAllowed ? 'Allowed' : 'Enable'}
                  </Text>
                </Pressable>
              </View>
            ) : null}
            {IS_ANDROID_OVERLAY_SUPPORTED ? (
              <View
                style={[
                  styles.switchRow,
                  styles.switchRowLast,
                  { borderColor: theme.border },
                ]}>
                <View style={styles.deviceInfo}>
                  <Text style={[styles.switchLabel, { color: theme.text }]}>
                    Full-screen over other apps
                  </Text>
                  <Text style={{ color: theme.textSecondary, fontSize: 11 }}>
                    Optional: show full-screen calls while screen is unlocked
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Manage display over other apps permission"
                  onPress={() => void openOverlaySettings()}
                  style={[
                    styles.themePill,
                    {
                      backgroundColor: overlayCallAllowed
                        ? theme.backgroundElement
                        : Brand.colors.primary,
                    },
                  ]}>
                  <Text
                    style={{
                      color: overlayCallAllowed
                        ? theme.text
                        : Brand.colors.primaryForeground,
                      fontSize: 12,
                      fontWeight: '700',
                    }}>
                    {overlayCallAllowed ? 'Allowed' : 'Enable'}
                  </Text>
                </Pressable>
              </View>
            ) : null}

          </View>

          <View style={styles.section}>
            <SectionHeader
              title="Encryption & Linked Devices"
              name={{ ios: 'key.fill', android: 'key', web: 'key' }}
              right={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Refresh linked devices"
                  disabled={devicesLoading}
                  onPress={() => void handleRefreshDevices()}
                  hitSlop={8}>
                  <Text
                    style={{
                      color: Brand.colors.primaryRing,
                      fontSize: 12,
                      fontWeight: '700',
                    }}>
                    {devicesLoading ? 'Refreshing…' : 'Refresh'}
                  </Text>
                </Pressable>
              }
            />

            {devices.length === 0 ? (
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                No E2EE devices registered yet.
              </Text>
            ) : (
              <View style={styles.deviceList}>
                {devices.map((dev) => {
                  const isCurrent = dev.deviceId === currentDeviceId;
                  const busy = revokingDeviceId === dev.deviceId;
                  return (
                    <View
                      key={dev.id}
                      style={[
                        styles.deviceRow,
                        {
                          backgroundColor: theme.backgroundElement,
                          borderColor: theme.border,
                        },
                      ]}>
                      <View style={styles.deviceInfo}>
                        <Text
                          numberOfLines={1}
                          style={[styles.deviceName, { color: theme.text }]}>
                          {dev.deviceName}
                          {isCurrent ? ' (This device)' : ''}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={{ color: theme.textSecondary, fontSize: 11 }}>
                          ID {dev.deviceId} · Prekeys: {dev.availablePreKeys} ·{' '}
                          {dev.isRevoked
                            ? 'Revoked'
                            : `Active (${new Date(dev.lastSeenAt).toLocaleDateString()})`}
                        </Text>
                      </View>
                      {!dev.isRevoked ? (
                        <Pressable
                          disabled={busy}
                          onPress={() =>
                            handleConfirmRevokeDevice(dev.deviceId, dev.deviceName)
                          }
                          style={[
                            styles.revokeBtn,
                            { borderColor: theme.error, opacity: busy ? 0.5 : 1 },
                          ]}>
                          <Text
                            style={{
                              color: theme.error,
                              fontSize: 11,
                              fontWeight: '700',
                            }}>
                            {busy ? 'Revoking…' : 'Revoke'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            )}

            <Text style={[styles.sectionSubTitle, { color: theme.text }]}>
              Verify Safety Number
            </Text>
            {safetyContacts.length === 0 ? (
              <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                No contacts available to verify safety numbers.
              </Text>
            ) : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.contactChipsRow}>
                {safetyContacts.map((c) => {
                  const selected = selectedContact?.id === c.id;
                  return (
                    <Pressable
                      key={c.id}
                      onPress={() => void handleInspectSafetyNumber(c)}
                      style={[
                        styles.contactChip,
                        {
                          backgroundColor: selected
                            ? Brand.colors.primary
                            : theme.backgroundElement,
                          borderColor: theme.border,
                        },
                      ]}>
                      <Text
                        style={{
                          color: selected
                            ? Brand.colors.primaryForeground
                            : theme.text,
                          fontSize: 12,
                          fontWeight: '600',
                        }}>
                        {c.name || c.username || "Unknown"}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            )}

            {selectedContact ? (
              <View
                style={[
                  styles.safetyBox,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                ]}>
                <Text style={{ color: theme.text, fontSize: 12, fontWeight: '700' }}>
                  Safety number with {selectedContact.name}
                </Text>
                {safetyLoading ? (
                  <ActivityIndicator
                    color={Brand.colors.primary}
                    size="small"
                    style={{ marginVertical: 6 }}
                  />
                ) : safetyNumber ? (
                  <Text
                    selectable
                    style={[styles.safetyDigits, { color: theme.text }]}>
                    {formatSafetyNumber(safetyNumber)}
                  </Text>
                ) : (
                  <Text style={{ color: theme.textSecondary, fontSize: 12 }}>
                    No active E2EE identity key found for this contact.
                  </Text>
                )}
              </View>
            ) : null}

          </View>

          <View style={styles.section}>
            <SectionHeader
              title="Storage & Cache"
              name={{
                ios: 'internaldrive.fill',
                android: 'storage',
                web: 'storage',
              }}
            />
            <View
              style={[
                styles.storageCard,
                { backgroundColor: theme.backgroundElement, borderColor: theme.border },
              ]}>
              <View style={styles.storageRow}>
                <Text style={[styles.storageLabel, { color: theme.text }]}>Cache usage</Text>
                <Text style={[styles.storageValue, { color: theme.textSecondary }]}>
                  {cacheBytes === null
                    ? '…'
                    : `${formatCacheMb(cacheBytes)} / ${formatCacheMb(cacheCapacityBytes)}`}
                </Text>
              </View>
              <View style={[styles.storageTrack, { backgroundColor: theme.border }]}>
                <View
                  style={[
                    styles.storageFill,
                    { width: `${cachePercent}%`, backgroundColor: Brand.colors.primary },
                  ]}
                />
              </View>
              <Pressable
                disabled={clearingCache}
                onPress={handleClearCache}
                style={[
                  styles.clearCacheBtn,
                  { borderColor: theme.error, opacity: clearingCache ? 0.6 : 1 },
                ]}>
                <Text style={[styles.clearCacheText, { color: theme.error }]}>
                  {clearingCache ? 'Clearing…' : 'Clear Cache'}
                </Text>
              </Pressable>
            </View>
          </View>

          <View
            style={[styles.separator, { backgroundColor: theme.border }]}
          />

            <Pressable
              onPress={() => {
                goBack();
                void signOut();
              }}
              style={({ pressed }) => [
                styles.signOutBtn,
                { backgroundColor: theme.error },
                pressed && styles.pressed,
              ]}>
              <SymbolView
                name={{
                  ios: 'rectangle.portrait.and.arrow.right',
                  android: 'logout',
                  web: 'logout',
                }}
                size={16}
                tintColor="#FFFFFF"
              />
              <Text style={[styles.signOutText, { color: '#FFFFFF' }]}>
                Sign out
              </Text>
            </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 16 },
  header: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  title: { fontSize: 20, fontWeight: '700' },
  body: { gap: 24, paddingBottom: 28 },
  avatarSection: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  avatarProgressTrack: {
    borderRadius: 999,
    height: 4,
    overflow: 'hidden',
    width: 160,
  },
  avatarProgressFill: { height: '100%' },
  avatarActions: {
    flexDirection: 'row',
    gap: 8,
  },
  avatarBtn: {
    alignItems: 'center',
    borderRadius: 10,
    justifyContent: 'center',
    minWidth: 96,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  avatarBtnPrimaryText: {
    color: Brand.colors.primaryForeground,
    fontSize: 13,
    fontWeight: '700',
  },
  avatarBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  section: { gap: 12 },
  sectionTitleRow: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  sectionIconWrap: {
    alignItems: 'center',
    borderRadius: 999,
    height: 26,
    justifyContent: 'center',
    width: 26,
  },
  sectionTitleText: { fontSize: 16, fontWeight: '700', letterSpacing: -0.2 },
  sectionSubTitle: { fontSize: 13, fontWeight: '700', marginTop: 4 },
  separator: { height: 1 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14,
    height: 42,
    paddingHorizontal: 12,
  },
  bioFieldWrap: {
    gap: 4,
  },
  bioInput: {
    height: undefined,
    minHeight: 88,
    paddingBottom: 10,
    paddingTop: 10,
  },
  bioCounter: {
    alignSelf: 'flex-end',
    fontSize: 12,
  },
  saveBtn: {
    alignItems: 'center',
    borderRadius: 12,
    paddingVertical: 11,
  },
  saveText: {
    color: Brand.colors.primaryForeground,
    fontSize: 14,
    fontWeight: '700',
  },
  themeRow: { flexDirection: 'row', gap: 8 },
  themePill: {
    alignItems: 'center',
    borderRadius: 999,
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  switchRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  switchRowLast: { borderBottomWidth: 0 },
  switchLabel: { fontSize: 14, fontWeight: '500' },
  signOutBtn: {
    alignItems: 'center',
    borderRadius: 12,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    marginTop: 12,
    paddingVertical: 12,
  },
  signOutText: { fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.85 },
  sectionHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  deviceList: { gap: 8 },
  deviceRow: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  deviceInfo: { flex: 1, gap: 2, minWidth: 0 },
  deviceName: { fontSize: 13, fontWeight: '700' },
  revokeBtn: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  contactChipsRow: { gap: 8, paddingVertical: 2 },
  contactChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  safetyBox: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
    padding: 12,
  },
  safetyDigits: {
    fontFamily: 'monospace',
    fontSize: 13,
    letterSpacing: 0.8,
    lineHeight: 20,
  },
  storageCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 10,
    padding: 14,
  },
  storageRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  storageLabel: { fontSize: 14, fontWeight: '600' },
  storageValue: { fontSize: 13, fontWeight: '600' },
  storageTrack: {
    borderRadius: 999,
    height: 8,
    overflow: 'hidden',
  },
  storageFill: { height: '100%' },
  clearCacheBtn: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
  },
  clearCacheText: { fontSize: 14, fontWeight: '700' },
});
