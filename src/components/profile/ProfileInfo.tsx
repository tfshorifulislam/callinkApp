import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { memo, type ComponentProps } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import type { ProfileRelationshipKind } from "@/hooks/use-profile-relationship";
import { useTheme } from "@/hooks/use-theme";

function formatCount(value: number | null): string {
  return value === null ? "—" : String(value);
}

export interface ProfileInfoProps {
  isOwnProfile: boolean;
  name: string;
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
 * header): avatar, display name & verification badge, Posts/Mutual counts, bio,
 * and owner/visitor action buttons.
 */
export const ProfileInfo = memo(function ProfileInfo({
  isOwnProfile,
  name,
  avatarUrl,
  bio,
  isVerified,
  postCount,
  mutualCount,
  onEditProfile,
  relationship,
}: ProfileInfoProps) {
  const theme = useTheme();
  const router = useRouter();

  return (
    <>
      <View style={styles.infoSection}>
        <View style={styles.infoRow}>
          <AvatarBadge uri={avatarUrl} name={name} size={64} />
          <View style={styles.infoRight}>
            <View style={styles.displayNameRow}>
              <Text
                numberOfLines={1}
                style={[styles.displayName, { color: theme.text }]}
              >
                {name}
              </Text>
              {isVerified ? <VerifiedSeal size={19} /> : null}
            </View>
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

        {bio.trim().length > 0 ? (
          <Text style={[styles.bioText, { color: theme.text }]}>
            {bio.trim()}
          </Text>
        ) : null}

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
                  opacity: relationship.disabled ? 0.6 : 1,
                },
                !relationship.disabled && pressed && styles.pressed,
              ]}
            >
              {relationship.kind === "loading" || relationship.acting ? (
                <ActivityIndicator
                  size="small"
                  color={relationship.foreground}
                />
              ) : (
                <>
                  <SymbolView
                    name={relationship.iconName}
                    size={16}
                    tintColor={relationship.foreground}
                  />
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
                { backgroundColor: theme.backgroundElement },
                pressed && styles.pressed,
              ]}
            >
              <SymbolView
                name={{
                  ios: "chart.bar.fill",
                  android: "bar_chart",
                  web: "bar_chart",
                }}
                size={16}
                tintColor={theme.text}
              />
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
                {
                  backgroundColor: theme.backgroundElement,
                  opacity: relationship.openingChat ? 0.6 : 1,
                },
                !relationship.openingChat && pressed && styles.pressed,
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

      <View style={[styles.divider, { borderBottomColor: theme.border }]} />
      <View style={styles.listHeaderBottomGap} />
    </>
  );
});

const styles = StyleSheet.create({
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
  displayNameRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
  },
  displayName: {
    flexShrink: 1,
    includeFontPadding: false,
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
  bioText: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: "left",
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
    minHeight: 38,
    paddingVertical: 8,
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
  listHeaderBottomGap: {
    height: 8,
  },
});
