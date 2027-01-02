import * as ImagePicker from "expo-image-picker";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { SettingsScreenShell } from "@/components/settings/SettingsLayout";
import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { useMySettings } from "@/hooks/use-my-settings";
import { useTheme } from "@/hooks/use-theme";
import {
  buildProfileUpdatePayload,
  extractUsernameSuffix,
  formatCooldownDate,
  isProfileFieldLocked,
  parseProfileUpdateError,
  USERNAME_PREFIX,
  USERNAME_SUFFIX_REGEX,
} from "@/services/api/profile-cooldown";
import { uploadProfileAvatar } from "@/services/api/users.api";

const BIO_MAX_LENGTH = 200;

export default function EditProfileScreen() {
  const theme = useTheme();
  const {
    profile,
    handleProfileUpdated,
    refetchProfile,
    updateMyProfileMutation,
  } = useMySettings();
  const [bioDirty, setBioDirty] = useState(false);

  const [name, setName] = useState(profile?.name ?? "");
  const [username, setUsername] = useState(() =>
    extractUsernameSuffix(profile?.username ?? ""),
  );
  const [bio, setBio] = useState(profile?.bio ?? "");
  const [syncedProfileId, setSyncedProfileId] = useState(profile?.id ?? "");
  const [saving, setSaving] = useState(false);

  const [pickedAvatar, setPickedAvatar] = useState<{
    uri: string;
    fileName?: string;
    mimeType?: string;
  } | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarProgress, setAvatarProgress] = useState(0);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const bioFocusedRef = useRef(false);

  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      if (bioFocusedRef.current) {
        scrollRef.current?.scrollToEnd({ animated: true });
      }
    });
    return () => sub.remove();
  }, []);

  if (profile && syncedProfileId !== profile.id) {
    setSyncedProfileId(profile.id);
    setName(profile.name);
    setUsername(extractUsernameSuffix(profile.username));
    if (!bioDirty) {
      setBio(profile.bio || "");
    }
  }

  const isNameLocked = isProfileFieldLocked(profile?.nextNameUpdateAt);
  const isUsernameLocked = isProfileFieldLocked(profile?.nextUsernameUpdateAt);
  const nameCooldownDate = formatCooldownDate(profile?.nextNameUpdateAt);
  const usernameCooldownDate = formatCooldownDate(
    profile?.nextUsernameUpdateAt,
  );

  const handlePickAvatar = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(
        "Permission required",
        "Please allow photo library access to choose a profile photo.",
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setPickedAvatar({
      uri: asset.uri,
      fileName: asset.fileName ?? `avatar-${Date.now()}.jpg`,
      mimeType: asset.mimeType ?? "image/jpeg",
    });
  };

  const handleUploadAvatar = async () => {
    if (!pickedAvatar || avatarBusy) return;
    setAvatarBusy(true);
    setAvatarProgress(5);
    try {
      const updated = await uploadProfileAvatar(pickedAvatar, (pct) =>
        setAvatarProgress(pct),
      );
      handleProfileUpdated(updated);
      void refetchProfile();
      setPickedAvatar(null);
      setAvatarProgress(0);
    } catch (err) {
      Alert.alert(
        "Avatar upload failed",
        err instanceof Error ? err.message : "Could not upload profile photo.",
      );
    } finally {
      setAvatarBusy(false);
      setAvatarProgress(0);
    }
  };

  const handleRemoveAvatar = () => {
    if (!profile?.avatarUrl || avatarBusy) return;
    Alert.alert(
      "Remove profile photo?",
      "Your avatar will revert to your initials.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            setAvatarBusy(true);
            void updateMyProfileMutation({ avatarUrl: null })
              .unwrap()
              .then((updated) => {
                handleProfileUpdated(updated);
                void refetchProfile();
              })
              .catch((err) => {
                Alert.alert(
                  "Remove failed",
                  err instanceof Error
                    ? err.message
                    : "Could not remove profile photo.",
                );
              })
              .finally(() => setAvatarBusy(false));
          },
        },
      ],
    );
  };

  const handleBioChange = (text: string) => {
    setBioDirty(true);
    setBio(
      text.length > BIO_MAX_LENGTH && text.length >= bio.length
        ? text.slice(0, BIO_MAX_LENGTH)
        : text,
    );
  };

  const handleSaveProfile = async () => {
    const trimmedName = name.trim();
    const trimmedSuffix = extractUsernameSuffix(username);
    const trimmedBio = bio.trim();
    if (
      (!isNameLocked && !trimmedName) ||
      (!isUsernameLocked && !trimmedSuffix) ||
      saving
    ) {
      return;
    }
    if (!isUsernameLocked && !USERNAME_SUFFIX_REGEX.test(trimmedSuffix)) {
      Alert.alert(
        "Invalid username",
        "Username suffix must be 3-30 characters (letters, numbers, underscores).",
      );
      return;
    }
    if (trimmedBio.length > BIO_MAX_LENGTH) {
      Alert.alert(
        "Invalid bio",
        `Bio must be ${BIO_MAX_LENGTH} characters or less.`,
      );
      return;
    }
    const payload = buildProfileUpdatePayload({
      profile,
      name,
      username,
      bio,
      isNameLocked,
      isUsernameLocked,
    });
    if (Object.keys(payload).length === 0) {
      Alert.alert("Saved", "Your profile is up to date.");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateMyProfileMutation(payload).unwrap();
      setBioDirty(false);
      setName(updated.name);
      setUsername(extractUsernameSuffix(updated.username));
      setBio(updated.bio || "");
      handleProfileUpdated(updated);
      void refetchProfile();
      Alert.alert("Saved", "Your profile has been updated.");
    } catch (err) {
      const parsed = parseProfileUpdateError(err);
      if (
        parsed.status === 429 &&
        (parsed.code === "NAME_UPDATE_COOLDOWN" ||
          parsed.code === "USERNAME_UPDATE_COOLDOWN")
      ) {
        const formatted = formatCooldownDate(parsed.nextEligibleAt);
        if (parsed.code === "NAME_UPDATE_COOLDOWN") {
          if (profile) {
            setName(profile.name);
            if (parsed.nextEligibleAt) {
              handleProfileUpdated({
                ...profile,
                nextNameUpdateAt: parsed.nextEligibleAt,
              });
            }
          }
          void refetchProfile();
          Alert.alert(
            "Name update locked",
            formatted
              ? `You can change your name again on ${formatted}.`
              : parsed.message ||
                  "Please wait before changing your name again.",
          );
        } else {
          if (profile) {
            setUsername(extractUsernameSuffix(profile.username));
            if (parsed.nextEligibleAt) {
              handleProfileUpdated({
                ...profile,
                nextUsernameUpdateAt: parsed.nextEligibleAt,
              });
            }
          }
          void refetchProfile();
          Alert.alert(
            "Username update locked",
            formatted
              ? `You can change your username again on ${formatted}.`
              : parsed.message ||
                  "Please wait before changing your username again.",
          );
        }
        return;
      }
      Alert.alert(
        "Update failed",
        parsed.message || "Could not update profile.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsScreenShell
      title="Profile Name"
      scrollRef={scrollRef}
      contentContainerStyle={styles.body}
    >
      <View style={styles.avatarSection}>
        <AvatarBadge
          uri={pickedAvatar?.uri ?? profile?.avatarUrl ?? null}
          name={profile?.name || name || "beeSky"}
          size={84}
        />

        {avatarBusy && avatarProgress > 0 ? (
          <View
            style={[
              styles.avatarProgressTrack,
              { backgroundColor: theme.backgroundElement },
            ]}
          >
            <View
              style={[
                styles.avatarProgressFill,
                {
                  width: `${avatarProgress}%`,
                  backgroundColor: theme.primary,
                },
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
                style={({ pressed }) => [
                  styles.avatarBtn,
                  {
                    backgroundColor: theme.primary,
                    opacity: avatarBusy ? 0.6 : 1,
                  },
                  !avatarBusy && pressed && styles.pressed,
                ]}
              >
                {avatarBusy ? (
                  <ActivityIndicator
                    color={theme.primaryForeground}
                    size="small"
                  />
                ) : (
                  <Text
                    style={[
                      styles.avatarBtnPrimaryText,
                      { color: theme.primaryForeground },
                    ]}
                  >
                    Save Photo
                  </Text>
                )}
              </Pressable>
              <Pressable
                disabled={avatarBusy}
                onPress={() => setPickedAvatar(null)}
                style={({ pressed }) => [
                  styles.avatarBtn,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    borderWidth: 1,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.avatarBtnText, { color: theme.text }]}>
                  Cancel
                </Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable
                disabled={avatarBusy}
                onPress={() => void handlePickAvatar()}
                style={({ pressed }) => [
                  styles.avatarBtn,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    borderWidth: 1,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.avatarBtnText, { color: theme.text }]}>
                  {profile?.avatarUrl ? "Change Photo" : "Add Photo"}
                </Text>
              </Pressable>
              {profile?.avatarUrl ? (
                <Pressable
                  disabled={avatarBusy}
                  onPress={handleRemoveAvatar}
                  style={({ pressed }) => [
                    styles.avatarBtn,
                    {
                      backgroundColor: theme.backgroundElement,
                      borderColor: theme.border,
                      borderWidth: 1,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.avatarBtnText, { color: theme.error }]}>
                    Remove
                  </Text>
                </Pressable>
              ) : null}
            </>
          )}
        </View>
      </View>

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          Profile Name
        </Text>
        <TextInput
          editable={!isNameLocked}
          value={name}
          onChangeText={setName}
          placeholder="Display name"
          placeholderTextColor={theme.textSecondary}
          style={[
            styles.input,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
              color: isNameLocked ? theme.textSecondary : theme.text,
            },
            isNameLocked && styles.inputDisabled,
          ]}
        />
        {isNameLocked && nameCooldownDate ? (
          <Text style={[styles.cooldownHint, { color: theme.textSecondary }]}>
            You can change your name again on {nameCooldownDate}.
          </Text>
        ) : null}
      </View>

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          Username
        </Text>
        <View
          style={[
            styles.usernameRow,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
            isUsernameLocked && styles.inputDisabled,
          ]}
        >
          <Text
            style={[
              styles.usernamePrefix,
              { color: theme.textSecondary },
            ]}
          >
            @{USERNAME_PREFIX}
          </Text>
          <TextInput
            editable={!isUsernameLocked}
            value={username}
            onChangeText={(text) =>
              setUsername(extractUsernameSuffix(text))
            }
            placeholder="username"
            autoCapitalize="none"
            autoCorrect={false}
            placeholderTextColor={theme.textSecondary}
            style={[
              styles.usernameInput,
              {
                color: isUsernameLocked ? theme.textSecondary : theme.text,
              },
            ]}
          />
        </View>
        {isUsernameLocked && usernameCooldownDate ? (
          <Text style={[styles.cooldownHint, { color: theme.textSecondary }]}>
            You can change your username again on {usernameCooldownDate}.
          </Text>
        ) : null}
      </View>

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: theme.textSecondary }]}>
          Bio
        </Text>
        <TextInput
          value={bio}
          onChangeText={handleBioChange}
          onFocus={() => {
            bioFocusedRef.current = true;
            setTimeout(() => {
              scrollRef.current?.scrollToEnd({ animated: true });
            }, 120);
          }}
          onBlur={() => {
            bioFocusedRef.current = false;
          }}
          placeholder="Bio"
          placeholderTextColor={theme.textSecondary}
          multiline
          scrollEnabled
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
          ]}
        >
          {bio.length}/{BIO_MAX_LENGTH}
        </Text>
      </View>

      <Pressable
        disabled={saving}
        onPress={() => void handleSaveProfile()}
        style={({ pressed }) => [
          styles.saveBtn,
          {
            backgroundColor: theme.primary,
            opacity: saving ? 0.6 : 1,
          },
          !saving && pressed && styles.pressed,
        ]}
      >
        <Text style={[styles.saveText, { color: theme.primaryForeground }]}>
          {saving ? "Saving…" : "Save Profile"}
        </Text>
      </Pressable>
    </SettingsScreenShell>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 16,
    paddingBottom: 24,
    paddingHorizontal: 16,
    paddingTop: 20,
  },
  avatarSection: {
    alignItems: "center",
    gap: 12,
    paddingBottom: 6,
  },
  avatarProgressTrack: {
    borderRadius: 999,
    height: 4,
    overflow: "hidden",
    width: 160,
  },
  avatarProgressFill: {
    height: "100%",
  },
  avatarActions: {
    flexDirection: "row",
    gap: 10,
  },
  avatarBtn: {
    alignItems: "center",
    borderRadius: 10,
    justifyContent: "center",
    minWidth: 104,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  avatarBtnPrimaryText: {
    fontSize: 13,
    fontWeight: "700",
  },
  avatarBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  usernameRow: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    minHeight: 44,
    paddingHorizontal: 14,
  },
  usernamePrefix: {
    fontSize: 15,
    fontWeight: "600",
  },
  usernameInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 10,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 15,
    height: 44,
    paddingHorizontal: 14,
  },
  inputDisabled: {
    opacity: 0.6,
  },
  cooldownHint: {
    fontSize: 12,
    lineHeight: 16,
  },
  bioInput: {
    height: undefined,
    maxHeight: 160,
    minHeight: 96,
    paddingBottom: 12,
    paddingTop: 12,
  },
  bioCounter: {
    alignSelf: "flex-end",
    fontSize: 12,
  },
  saveBtn: {
    alignItems: "center",
    borderRadius: 12,
    marginTop: 6,
    paddingVertical: 13,
  },
  saveText: {
    fontSize: 15,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.72,
  },
});
