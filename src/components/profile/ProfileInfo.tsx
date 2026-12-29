import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Share } from "lucide-react-native";
import { memo, useState, type ComponentProps } from "react";
import {
  ActivityIndicator,
  Pressable,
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
import { useColorScheme } from "@/hooks/use-color-scheme";
import type { ProfileRelationshipKind } from "@/hooks/use-profile-relationship";
import { useTheme } from "@/hooks/use-theme";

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
  mutualCount: number | null;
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
  mutualCount,
  onEditProfile,
  relationship,
}: ProfileInfoProps) {
  const theme = useTheme();
  const colorScheme = useColorScheme();
  const primaryButtonTextColor = colorScheme === "dark" ? "#000000" : "#FFFFFF";
  const router = useRouter();
  const [shareProfileVisible, setShareProfileVisible] = useState(false);
  const cleanUsername = username?.trim().replace(/^@/, "") ?? "";
  const trimmedBio = bio.trim();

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

        <View style={styles.tabBarWrap}>
          <View style={styles.tabBarTrack}>
            <View style={styles.tabBarItem}>
              <Text style={[styles.tabBarLabel, { color: theme.text }]}>
                Posts
              </Text>
              <View
                style={[
                  styles.tabActiveIndicator,
                  { backgroundColor: theme.text },
                ]}
              />
            </View>
          </View>
          <View
            style={[styles.tabBarDivider, { backgroundColor: theme.border }]}
          />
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
            <Text style={[styles.statLabel, { color: theme.textSecondary }]}>
              Mutual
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

      <View style={styles.tabBarWrap}>
        <View style={styles.tabBarTrack}>
          <View style={styles.tabBarItem}>
            <Text style={[styles.tabBarLabel, { color: theme.text }]}>
              Posts
            </Text>
            <View
              style={[
                styles.tabActiveIndicator,
                { backgroundColor: theme.text },
              ]}
            />
          </View>
        </View>
        <View
          style={[styles.tabBarDivider, { backgroundColor: theme.border }]}
        />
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
  tabBarWrap: {
    width: "100%",
  },
  tabBarTrack: {
    alignItems: "flex-start",
    flexDirection: "row",
    paddingHorizontal: 16,
  },
  tabBarItem: {
    alignItems: "center",
    paddingTop: 6,
  },
  tabBarLabel: {
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: -0.1,
  },
  tabActiveIndicator: {
    alignSelf: "stretch",
    borderRadius: 999,
    height: 2,
    marginTop: 9,
  },
  tabBarDivider: {
    height: StyleSheet.hairlineWidth,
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
});
