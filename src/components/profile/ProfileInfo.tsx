import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Share, Users, X } from "lucide-react-native";
import { memo, useEffect, useState, type ComponentProps } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import {
  SkeletonBox,
  SkeletonCircle,
  SkeletonText,
} from "@/components/shared/Skeleton";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { ShareProfileModal } from "@/components/profile/ShareProfileModal";
import { Colors } from "@/constants/theme";
import type { ProfileRelationshipKind } from "@/hooks/use-profile-relationship";
import { useTheme } from "@/hooks/use-theme";
import {
  getCachedUserJoinedSpaces,
  getUserJoinedSpaces,
  subscribeSpaceDeletions,
  subscribeSpaceUpdates,
} from "@/services/api/spaces.api";
import type { SpaceItem } from "@/types/chat";

function formatCount(value: number | null): string {
  return value === null ? "—" : String(value);
}

export interface ProfileInfoProps {
  isOwnProfile: boolean;
  isLoading?: boolean;
  name: string;
  username?: string;
  userId?: string;
  avatarUrl: string | null;
  bio: string;
  isVerified: boolean;
  postCount: number | null;
  followersCount: number | null;
  followingCount: number | null;
  onEditProfile?: () => void;
  relationship: {
    kind: ProfileRelationshipKind;
    label: string;
    isPrimary: boolean;
    iconName: ComponentProps<typeof SymbolView>["name"];
    foreground: string;
    disabled: boolean;
    acting: boolean;
    onPress: () => void;
    openingChat: boolean;
    onMessagePress: () => void;
  };
}

/**
 * Scrollable Profile summary section (rendered as the profile feed list's
 * header): Threads-inspired identity header, bio, inline Posts/Mutual stats,
 * owner/visitor action buttons, and active Posts feed indicator.
 */
export const ProfileInfo = memo(function ProfileInfo({
  isOwnProfile,
  isLoading = false,
  name,
  username,
  userId,
  avatarUrl,
  bio,
  isVerified,
  postCount,
  followersCount,
  followingCount,
  onEditProfile,
  relationship,
}: ProfileInfoProps) {
  const theme = useTheme();
  const primaryButtonTextColor = theme.primaryForeground;
  const router = useRouter();
  const [shareProfileVisible, setShareProfileVisible] = useState(false);
  const [spacesModalVisible, setSpacesModalVisible] = useState(false);
  const [joinedSpaces, setJoinedSpaces] = useState<SpaceItem[]>(() =>
    userId ? (getCachedUserJoinedSpaces(userId) ?? []) : []
  );
  const cleanUsername = username?.trim().replace(/^@/, "") ?? "";
  const trimmedBio = bio.trim();

  useEffect(() => {
    if (!userId) {
      setJoinedSpaces([]);
      return;
    }
    let active = true;
    const loadSpaces = (force = false) => {
      getUserJoinedSpaces(userId, { force })
        .then((items) => {
          if (active) setJoinedSpaces(items);
        })
        .catch(() => {});
    };
    loadSpaces(false);
    const unsub = subscribeSpaceUpdates(() => {
      loadSpaces(true);
    });
    const unsubDelete = subscribeSpaceDeletions(() => {
      loadSpaces(true);
    });
    return () => {
      active = false;
      unsub();
      unsubDelete();
    };
  }, [userId]);

  if (isLoading) {
    return (
      <>
        <View style={styles.infoSection}>
          <View style={styles.heroRow}>
            <View style={styles.identityCol}>
              <View style={styles.skeletonNameRow}>
                <SkeletonText width={156} height={22} />
              </View>
              <SkeletonText
                width={104}
                height={14}
                style={styles.skeletonUsername}
              />
            </View>

            <View style={styles.avatarRing}>
              <SkeletonCircle size={68} />
            </View>
          </View>

          <SkeletonText width="86%" height={14} style={styles.skeletonBioLine1} />
          <SkeletonText width="54%" height={14} style={styles.skeletonBioLine2} />

          <View style={styles.statsRow}>
            <SkeletonText width={58} height={14} />
            <SkeletonText width={64} height={14} />
          </View>

          <View style={styles.buttonsRow}>
            <SkeletonBox height={36} borderRadius={10} style={styles.skeletonButton} />
            <SkeletonBox height={36} borderRadius={10} style={styles.skeletonButton} />
            <SkeletonBox
              height={36}
              borderRadius={10}
              style={styles.skeletonShareButton}
            />
          </View>
        </View>
      </>
    );
  }

  return (
    <>
      <View style={styles.infoSection}>
        <View style={styles.heroRow}>
          <View style={styles.identityCol}>
            <View style={styles.displayNameRow}>
              <Text
                numberOfLines={1}
                style={[styles.displayName, { color: theme.text }]}
              >
                {name}
              </Text>
              {isVerified ? <VerifiedSeal size={19} /> : null}
            </View>
            {cleanUsername ? (
              <Text
                numberOfLines={1}
                style={[styles.usernameText, { color: theme.textSecondary }]}
              >
                @{cleanUsername}
              </Text>
            ) : null}
          </View>

          <View style={styles.avatarRing}>
            <AvatarBadge uri={avatarUrl} name={name} size={68} />
          </View>
        </View>

        {trimmedBio.length > 0 ? (
          <Text style={[styles.bioText, { color: theme.text }]}>
            {trimmedBio}
          </Text>
        ) : null}

        {joinedSpaces.length > 0 ? (
          <View style={styles.spacesRow}>
            {joinedSpaces.slice(0, 2).map((space) => (
              <Pressable
                key={space.id}
                accessibilityRole="button"
                accessibilityLabel={`Open Space ${space.name}`}
                onPress={() => router.push(`/space/${space.id}` as never)}
                style={({ pressed }) => [
                  styles.spacePill,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.spacePillText, { color: theme.textSecondary }]}
                >
                  {space.name}
                </Text>
              </Pressable>
            ))}
            {joinedSpaces.length > 2 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Show all ${joinedSpaces.length} joined Spaces`}
                onPress={() => setSpacesModalVisible(true)}
                style={({ pressed }) => [
                  styles.moreSpacesCircle,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.moreSpacesText,
                    { color: theme.textSecondary },
                  ]}
                >
                  +{joinedSpaces.length - 2}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={[styles.statValue, { color: theme.text }]}>
              {formatCount(postCount)}
            </Text>
            <Text style={[styles.statLabel, { color: theme.textSecondary }]}>
              Posts
            </Text>
          </View>

          <Text
            style={[styles.statSeparator, { color: theme.textSecondary }]}
          >
            ·
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Followers"
            hitSlop={10}
            onPress={() =>
              router.push({
                pathname: "/mutual",
                params: { initialTab: "followers", userId: userId ?? "", from: "profile" },
              } as never)
            }
            style={({ pressed }) => [
              styles.stat,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.statValue, { color: theme.text }]}>
              {formatCount(followersCount)}
            </Text>
            <Text style={[styles.statLabel, { color: theme.textSecondary }]}>
              Followers
            </Text>
          </Pressable>

          <Text
            style={[styles.statSeparator, { color: theme.textSecondary }]}
          >
            ·
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Following"
            hitSlop={10}
            onPress={() =>
              router.push({
                pathname: "/mutual",
                params: { initialTab: "following", userId: userId ?? "", from: "profile" },
              } as never)
            }
            style={({ pressed }) => [
              styles.stat,
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.statValue, { color: theme.text }]}>
              {formatCount(followingCount)}
            </Text>
            <Text style={[styles.statLabel, { color: theme.textSecondary }]}>
              Following
            </Text>
          </Pressable>
        </View>

        <View style={styles.buttonsRow}>
          {isOwnProfile ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit Profile"
              onPress={onEditProfile}
              style={({ pressed }) => [
                styles.actionButton,
                {
                  backgroundColor: theme.primary,
                  borderColor: theme.primary,
                },
                pressed && styles.buttonPressed,
              ]}
            >
              <Text
                style={[
                  styles.actionButtonText,
                  { color: primaryButtonTextColor },
                ]}
              >
                Edit Profile
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={relationship.label}
              accessibilityState={{ disabled: relationship.disabled }}
              disabled={relationship.disabled}
              onPress={relationship.onPress}
              style={({ pressed }) => [
                styles.actionButton,
                {
                  backgroundColor: relationship.isPrimary
                    ? theme.primary
                    : theme.backgroundElement,
                  borderColor: relationship.isPrimary
                    ? theme.primary
                    : theme.subtleBorder,
                  opacity: relationship.disabled ? 0.6 : 1,
                },
                !relationship.disabled && pressed && styles.buttonPressed,
              ]}
            >
              {relationship.kind === "loading" || relationship.acting ? (
                <ActivityIndicator
                  size="small"
                  color={relationship.foreground}
                />
              ) : (
                <>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.actionButtonText,
                      { color: relationship.foreground },
                    ]}
                  >
                    {relationship.label}
                  </Text>
                </>
              )}
            </Pressable>
          )}

          {isOwnProfile ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dashboard"
              onPress={() => router.push("/dashboard")}
              style={({ pressed }) => [
                styles.actionButton,
                styles.secondaryButtonBorder,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={[styles.actionButtonText, { color: theme.text }]}>
                Dashboard
              </Text>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Message"
              accessibilityState={{ disabled: relationship.openingChat }}
              disabled={relationship.openingChat}
              onPress={relationship.onMessagePress}
              style={({ pressed }) => [
                styles.actionButton,
                styles.secondaryButtonBorder,
                {
                  backgroundColor: theme.backgroundElement,
                  opacity: relationship.openingChat ? 0.6 : 1,
                },
                !relationship.openingChat && pressed && styles.buttonPressed,
              ]}
            >
              <Text style={[styles.actionButtonText, { color: theme.text }]}>
                Message
              </Text>
            </Pressable>
          )}

          {cleanUsername ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share Profile"
              onPress={() => setShareProfileVisible(true)}
              style={({ pressed }) => [
                styles.shareButton,
                styles.secondaryButtonBorder,
                { backgroundColor: theme.backgroundElement },
                pressed && styles.buttonPressed,
              ]}
            >
              <Share size={16} color={theme.text} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {shareProfileVisible ? (
        <ShareProfileModal
          visible
          userId={userId}
          username={cleanUsername}
          name={name}
          avatarUrl={avatarUrl}
          onClose={() => setShareProfileVisible(false)}
        />
      ) : null}

      <Modal
        visible={spacesModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSpacesModalVisible(false)}
      >
        <Pressable
          style={[styles.modalBackdrop, { backgroundColor: theme.backdrop }]}
          onPress={() => setSpacesModalVisible(false)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              styles.spacesSheet,
              { backgroundColor: theme.sheetBg, borderColor: theme.border },
            ]}
          >
            <View style={styles.spacesSheetHandleWrap}>
              <View
                style={[
                  styles.spacesSheetHandle,
                  { backgroundColor: theme.sheetHandle },
                ]}
              />
            </View>
            <View
              style={[
                styles.spacesSheetHeader,
                { borderBottomColor: theme.sheetSeparator },
              ]}
            >
              <Text style={[styles.spacesSheetTitle, { color: theme.text }]}>
                Joined Spaces
              </Text>
              <Pressable
                accessibilityLabel="Close"
                hitSlop={8}
                onPress={() => setSpacesModalVisible(false)}
              >
                <X size={20} color={theme.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={styles.spacesSheetList}>
              {joinedSpaces.map((space) => (
                <Pressable
                  key={space.id}
                  onPress={() => {
                    setSpacesModalVisible(false);
                    router.push(`/space/${space.id}` as never);
                  }}
                  style={({ pressed }) => [
                    styles.spacesSheetRow,
                    { borderBottomColor: theme.sheetSeparator },
                    pressed && styles.pressed,
                  ]}
                >
                  <View
                    style={[
                      styles.spacesSheetIcon,
                      { backgroundColor: theme.backgroundElement },
                    ]}
                  >
                    <Users
                      size={16}
                      color={theme.textSecondary}
                      strokeWidth={2}
                    />
                  </View>
                  <View style={styles.spacesSheetMeta}>
                    <Text
                      numberOfLines={1}
                      style={[styles.spacesSheetName, { color: theme.text }]}
                    >
                      {space.name}
                    </Text>
                    <Text
                      style={[
                        styles.spacesSheetCount,
                        { color: theme.textSecondary },
                      ]}
                    >
                      {space.memberCount}{" "}
                      {space.memberCount === 1 ? "member" : "members"}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
});

const styles = StyleSheet.create({
  infoSection: {
    paddingBottom: 16,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  heroRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 16,
    justifyContent: "space-between",
  },
  identityCol: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  displayNameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  displayName: {
    flexShrink: 1,
    fontSize: 23,
    fontWeight: "700",
    includeFontPadding: false,
    letterSpacing: -0.45,
    lineHeight: 28,
  },
  usernameText: {
    fontSize: 14,
    fontWeight: "400",
    letterSpacing: -0.1,
    lineHeight: 19,
  },
  avatarRing: {
    borderColor: Colors.light.subtleBorder,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  bioText: {
    fontSize: 15,
    letterSpacing: -0.1,
    lineHeight: 21,
    marginTop: 12,
    textAlign: "left",
  },
  statsRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },
  stat: {
    alignItems: "baseline",
    flexDirection: "row",
    gap: 5,
  },
  statValue: {
    fontSize: 14,
    fontVariant: ["tabular-nums"],
    fontWeight: "600",
  },
  statLabel: {
    fontSize: 14,
    fontWeight: "400",
  },
  statSeparator: {
    fontSize: 14,
    opacity: 0.55,
  },
  buttonsRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 16,
  },
  actionButton: {
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    flexDirection: "row",
    gap: 7,
    justifyContent: "center",
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  secondaryButtonBorder: {
    borderColor: Colors.light.subtleBorder,
  },
  shareButton: {
    alignItems: "center",
    borderRadius: 10,
    borderWidth: 1,
    height: 36,
    justifyContent: "center",
    minWidth: 36,
    paddingHorizontal: 0,
    paddingVertical: 8,
    width: 36,
  },
  actionButtonText: {
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  buttonPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.985 }],
  },
  pressed: {
    opacity: 0.6,
  },
  skeletonNameRow: {
    height: 28,
    justifyContent: "center",
  },
  skeletonUsername: {
    marginTop: 3,
  },
  skeletonBioLine1: {
    marginTop: 15,
  },
  skeletonBioLine2: {
    marginTop: 7,
  },
  skeletonButton: {
    flex: 1,
  },
  skeletonShareButton: {
    flex: 0,
    width: 36,
  },
  spacesRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 10,
  },
  spacePill: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 160,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  spacePillText: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  moreSpacesCircle: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    height: 24,
    justifyContent: "center",
    minWidth: 26,
    paddingHorizontal: 6,
  },
  moreSpacesText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  spacesSheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    maxHeight: "60%",
    paddingBottom: 24,
  },
  spacesSheetHandleWrap: {
    alignItems: "center",
    paddingTop: 10,
  },
  spacesSheetHandle: {
    borderRadius: 999,
    height: 4,
    width: 36,
  },
  spacesSheetHeader: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  spacesSheetTitle: {
    fontSize: 16,
    fontWeight: "700",
  },
  spacesSheetList: {
    paddingHorizontal: 18,
  },
  spacesSheetRow: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingVertical: 12,
  },
  spacesSheetIcon: {
    alignItems: "center",
    borderRadius: 18,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  spacesSheetMeta: {
    flex: 1,
    gap: 2,
  },
  spacesSheetName: {
    fontSize: 15,
    fontWeight: "600",
  },
  spacesSheetCount: {
    fontSize: 12.5,
  },
});
