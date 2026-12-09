import * as ImagePicker from 'expo-image-picker';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { Brand } from '@/constants/brand';
import { useTheme } from '@/hooks/use-theme';
import { useE2ee } from '@/providers/e2ee-provider';
import { useThemePreference } from '@/providers/theme-preference-provider';
import {
  getContacts,
  updateMyProfile,
  updateMySettings,
  uploadProfileAvatar,
} from '@/services/api/users.api';
import type {
  PublicUser,
  UserPrivacySettings,
  UserProfile,
} from '@/types/chat';
import { AvatarBadge } from './AvatarBadge';

function formatSafetyNumber(raw: string): string {
  const digits = raw.replace(/\s+/g, '');
  const groups = digits.match(/.{1,5}/g);
  return groups ? groups.join(' ') : raw;
}

type SettingsModalProps = {
  visible: boolean;
  profile: UserProfile | null;
  onClose: () => void;
  onProfileUpdated: (next: UserProfile) => void;
  onSignOut: () => Promise<void>;
};

export function SettingsModal({
  visible,
  profile,
  onClose,
  onProfileUpdated,
  onSignOut,
}: SettingsModalProps) {
  const theme = useTheme();
  const themePref = useThemePreference();
  const {
    deviceId: currentDeviceId,
    devices,
    refreshDevices,
    revokeDevice,
    computeSafetyNumber,
  } = useE2ee();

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

  const handleModalShow = () => {
    setPickedAvatar(null);
    setAvatarProgress(0);
    setSelectedContact(null);
    setSafetyNumber(null);
    void refreshDevices().catch(() => {});
    void getContacts()
      .then((list) => setContacts(list))
      .catch(() => {});
    if (!profile) return;
    setName(profile.name);
    setUsername(profile.username);
    setBio(profile.bio || '');
    if (profile.settings) {
      setSettings(profile.settings);
    }
  };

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
      onProfileUpdated(updated);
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
          void updateMyProfile({ avatarUrl: null })
            .then((updated) => {
              onProfileUpdated(updated);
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

  const handleSaveProfile = async () => {
    if (!name.trim() || !username.trim() || saving) return;
    setSaving(true);
    try {
      const updated = await updateMyProfile({
        name: name.trim(),
        username: username.trim().replace(/^@+/, ''),
        bio: bio.trim(),
      });
      onProfileUpdated(updated);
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
      const saved = await updateMySettings({ [key]: val });
      setSettings(saved);
      if (profile) {
        onProfileUpdated({ ...profile, settings: saved });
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
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onShow={handleModalShow}
      onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>Profile & Settings</Text>
            <Pressable onPress={onClose} hitSlop={8}>
              <SymbolView
                name={{ ios: 'xmark', android: 'close', web: 'close' }}
                size={20}
                tintColor={theme.textSecondary}
              />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            <View style={styles.avatarSection}>
              <AvatarBadge
                uri={pickedAvatar?.uri ?? profile?.avatarUrl ?? null}
                name={profile?.name || name || 'Callink'}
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

            <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
              PROFILE
            </Text>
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
            <TextInput
              value={bio}
              onChangeText={setBio}
              placeholder="Bio"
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
            <Pressable
              disabled={saving}
              onPress={() => void handleSaveProfile()}
              style={[
                styles.saveBtn,
                { backgroundColor: Brand.colors.primary, opacity: saving ? 0.6 : 1 },
              ]}>
              <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save Profile'}</Text>
            </Pressable>

            <Text style={[styles.sectionTitle, { color: theme.textSecondary, marginTop: 8 }]}>
              APPEARANCE
            </Text>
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

            <Text style={[styles.sectionTitle, { color: theme.textSecondary, marginTop: 8 }]}>
              PRIVACY & NOTIFICATIONS
            </Text>
            {(
              [
                ['showOnlineStatus', 'Show online status'],
                ['showLastSeen', 'Show last seen'],
                ['showReadReceipts', 'Read receipts'],
                ['soundsEnabled', 'Notification sounds'],
              ] as const
            ).map(([key, label]) => (
              <View key={key} style={styles.switchRow}>
                <Text style={[styles.switchLabel, { color: theme.text }]}>{label}</Text>
                <Switch
                  value={settings[key]}
                  onValueChange={(val) => void handleToggleSetting(key, val)}
                  trackColor={{ true: Brand.colors.primary, false: theme.border }}
                />
              </View>
            ))}

            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: theme.textSecondary }]}>
                ENCRYPTION & LINKED DEVICES
              </Text>
              <Pressable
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
            </View>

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

            <Text style={[styles.sectionTitle, { color: theme.textSecondary, marginTop: 6 }]}>
              VERIFY SAFETY NUMBER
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

            <Pressable
              onPress={() => {
                onClose();
                void onSignOut();
              }}
              style={[styles.signOutBtn, { borderColor: theme.error }]}>
              <Text style={[styles.signOutText, { color: theme.error }]}>Sign out</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(0,0,0,0.5)',
    flex: 1,
    justifyContent: 'flex-end',
  },
  card: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    maxHeight: '88%',
    padding: 16,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: { fontSize: 18, fontWeight: '700' },
  body: { gap: 10, paddingBottom: 20 },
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
  sectionTitle: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14,
    height: 42,
    paddingHorizontal: 12,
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
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  switchRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  switchLabel: { fontSize: 14, fontWeight: '500' },
  signOutBtn: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 12,
    paddingVertical: 12,
  },
  signOutText: { fontSize: 14, fontWeight: '700' },
  sectionHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 8,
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
});
