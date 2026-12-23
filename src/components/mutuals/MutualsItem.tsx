import { memo } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { Brand } from "@/constants/brand";
import type { useTheme } from "@/hooks/use-theme";
import type {
  MutualFriend,
  MutualRequest,
  MutualUser,
} from "@/store/api/baseApi";

export type MutualThemeColors = ReturnType<typeof useTheme>;

function MutualUserMeta({
  user,
  theme,
}: {
  user: MutualUser;
  theme: MutualThemeColors;
}) {
  return (
    <View style={styles.userMeta}>
      <Text numberOfLines={1} style={[styles.userName, { color: theme.text }]}>
        {user.name}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.userUsername, { color: theme.textSecondary }]}
      >
        @{user.username}
      </Text>
    </View>
  );
}

export type MutualIncomingRowProps = {
  item: MutualRequest;
  theme: MutualThemeColors;
  acting: boolean;
  onOpenProfile: (user: MutualUser) => void;
  onMarkViewed: (item: MutualRequest) => void;
  onAccept: (item: MutualRequest) => void;
  onReject: (item: MutualRequest) => void;
};

export const MutualIncomingRow = memo(function MutualIncomingRow({
  item,
  theme,
  acting,
  onOpenProfile,
  onMarkViewed,
  onAccept,
  onReject,
}: MutualIncomingRowProps) {
  return (
    <View
      style={[
        styles.rowCard,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
    >
      <Pressable
        accessibilityLabel={`View profile of ${item.user.name}`}
        onPress={() => {
          onMarkViewed(item);
          onOpenProfile(item.user);
        }}
        style={styles.rowMainPressable}
      >
        <AvatarBadge
          uri={item.user.avatarUrl}
          name={item.user.name}
          size={48}
        />
        <MutualUserMeta user={item.user} theme={theme} />
      </Pressable>
      <View style={styles.rowActions}>
        <Pressable
          accessibilityLabel={`Reject request from ${item.user.name}`}
          disabled={acting}
          onPress={() => onReject(item)}
          style={[
            styles.rejectButton,
            { borderColor: theme.border, opacity: acting ? 0.6 : 1 },
          ]}
        >
          {acting ? (
            <ActivityIndicator size="small" color={theme.error} />
          ) : (
            <Text style={[styles.rejectButtonText, { color: theme.error }]}>
              Reject
            </Text>
          )}
        </Pressable>
        <Pressable
          accessibilityLabel={`Accept request from ${item.user.name}`}
          disabled={acting}
          onPress={() => onAccept(item)}
          style={[
            styles.acceptButton,
            {
              backgroundColor: Brand.colors.primary,
              opacity: acting ? 0.6 : 1,
            },
          ]}
        >
          <Text
            style={[
              styles.acceptButtonText,
              { color: Brand.colors.primaryForeground },
            ]}
          >
            Accept
          </Text>
        </Pressable>
      </View>
    </View>
  );
});

export type MutualOutgoingRowProps = {
  item: MutualRequest;
  theme: MutualThemeColors;
  acting: boolean;
  onOpenProfile: (user: MutualUser) => void;
  onCancel: (item: MutualRequest) => void;
};

export const MutualOutgoingRow = memo(function MutualOutgoingRow({
  item,
  theme,
  acting,
  onOpenProfile,
  onCancel,
}: MutualOutgoingRowProps) {
  return (
    <View
      style={[
        styles.rowCard,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
    >
      <Pressable
        accessibilityLabel={`View profile of ${item.user.name}`}
        onPress={() => onOpenProfile(item.user)}
        style={styles.rowMainPressable}
      >
        <AvatarBadge
          uri={item.user.avatarUrl}
          name={item.user.name}
          size={48}
        />
        <MutualUserMeta user={item.user} theme={theme} />
      </Pressable>
      <View style={styles.rowSideColumn}>
        <View
          style={[
            styles.statusChip,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <Text style={[styles.statusChipText, { color: theme.textSecondary }]}>
            Pending
          </Text>
        </View>
        <Pressable
          accessibilityLabel={`Cancel request sent to ${item.user.name}`}
          disabled={acting}
          onPress={() => onCancel(item)}
          style={[
            styles.cancelButton,
            { borderColor: theme.border, opacity: acting ? 0.6 : 1 },
          ]}
        >
          {acting ? (
            <ActivityIndicator size="small" color={theme.textSecondary} />
          ) : (
            <Text style={[styles.cancelButtonText, { color: theme.text }]}>
              Cancel Request
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
});

export type MutualAllRowProps = {
  item: MutualFriend;
  theme: MutualThemeColors;
  acting: boolean;
  onOpenProfile: (user: MutualUser) => void;
  onUnmutual: (item: MutualFriend) => void;
};

export const MutualAllRow = memo(function MutualAllRow({
  item,
  theme,
  acting,
  onOpenProfile,
  onUnmutual,
}: MutualAllRowProps) {
  return (
    <View
      style={[
        styles.rowCard,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
    >
      <Pressable
        accessibilityLabel={`View profile of ${item.user.name}`}
        onPress={() => onOpenProfile(item.user)}
        style={styles.rowMainPressable}
      >
        <AvatarBadge
          uri={item.user.avatarUrl}
          name={item.user.name}
          size={48}
        />
        <MutualUserMeta user={item.user} theme={theme} />
      </Pressable>
      <Pressable
        accessibilityLabel={`Unmutual ${item.user.name}`}
        disabled={acting}
        onPress={() => onUnmutual(item)}
        style={[
          styles.cancelButton,
          { borderColor: theme.border, opacity: acting ? 0.6 : 1 },
        ]}
      >
        {acting ? (
          <ActivityIndicator size="small" color={theme.textSecondary} />
        ) : (
          <Text style={[styles.cancelButtonText, { color: theme.text }]}>
            Unmutual
          </Text>
        )}
      </Pressable>
    </View>
  );
});

export const mutualRowStyles = StyleSheet.create({
  rowCard: {
    alignItems: "center",
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    padding: 14,
  },
  rowMainPressable: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 12,
    minWidth: 0,
  },
  userMeta: {
    flex: 1,
    minWidth: 0,
  },
  userName: {
    fontSize: 15,
    fontWeight: "700",
  },
  userUsername: {
    fontSize: 13,
    marginTop: 2,
  },
  rowActions: {
    flexDirection: "row",
    gap: 8,
  },
  rowSideColumn: {
    alignItems: "flex-end",
    gap: 8,
  },
  acceptButton: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  acceptButtonText: {
    fontSize: 13,
    fontWeight: "700",
  },
  rejectButton: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  rejectButtonText: {
    fontSize: 13,
    fontWeight: "700",
  },
  cancelButton: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  cancelButtonText: {
    fontSize: 13,
    fontWeight: "700",
  },
  statusChip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusChipText: {
    fontSize: 11,
    fontWeight: "700",
  },
});

const styles = mutualRowStyles;
