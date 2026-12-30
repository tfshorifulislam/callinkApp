import { memo } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { VerifiedSeal } from "@/components/shared/VerifiedSeal";
import { useTheme } from "@/hooks/use-theme";
import type { FollowUserItem } from "@/services/api/follows.api";
import type { PublicUser } from "@/types/chat";

export interface MutualsItemProps {
  item: FollowUserItem;
  acting: boolean;
  onOpenProfile: (user: PublicUser) => void;
  onToggleFollow: (item: FollowUserItem) => void;
}

export const MutualsItem = memo(function MutualsItem({
  item,
  acting,
  onOpenProfile,
  onToggleFollow,
}: MutualsItemProps) {
  const theme = useTheme();
  const user = item.user;
  const isSelf = item.followStatus === "self";
  const isPrimary =
    item.followStatus === "follow" || item.followStatus === "follow_back";

  const buttonLabel =
    item.followStatus === "following"
      ? "Following"
      : item.followStatus === "follow_back"
        ? "Follow Back"
        : "Follow";

  return (
    <View
      style={[
        styles.row,
        {
          borderBottomColor: theme.border,
          backgroundColor: theme.background,
        },
      ]}
    >
      <Pressable
        onPress={() => onOpenProfile(user)}
        style={styles.userArea}
        accessibilityRole="button"
        accessibilityLabel={`View ${user.name}'s profile`}
      >
        <AvatarBadge uri={user.avatarUrl} name={user.name} size={44} />
        <View style={styles.meta}>
          <View style={styles.nameRow}>
            <Text
              numberOfLines={1}
              style={[styles.name, { color: theme.text }]}
            >
              {user.name}
            </Text>
            {user.isVerified ? (
              <VerifiedSeal size={14} style={{ marginLeft: 4 }} />
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            style={[styles.username, { color: theme.textSecondary }]}
          >
            @{user.username}
          </Text>
        </View>
      </Pressable>

      {!isSelf ? (
        <Pressable
          disabled={acting}
          onPress={() => onToggleFollow(item)}
          accessibilityRole="button"
          accessibilityLabel={buttonLabel}
          style={({ pressed }) => [
            styles.followBtn,
            {
              backgroundColor: isPrimary
                ? theme.primary
                : theme.backgroundElement,
              borderColor: isPrimary ? theme.primary : theme.border,
              opacity: acting ? 0.6 : pressed ? 0.8 : 1,
            },
          ]}
        >
          {acting ? (
            <ActivityIndicator
              size="small"
              color={isPrimary ? theme.primaryForeground : theme.text}
            />
          ) : (
            <Text
              style={[
                styles.followBtnText,
                {
                  color: isPrimary ? theme.primaryForeground : theme.text,
                },
              ]}
            >
              {buttonLabel}
            </Text>
          )}
        </Pressable>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  userArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  meta: {
    flex: 1,
    minWidth: 0,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  name: {
    fontSize: 15,
    fontWeight: "600",
    flexShrink: 1,
  },
  username: {
    fontSize: 13,
    marginTop: 1,
  },
  followBtn: {
    minWidth: 96,
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  followBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
