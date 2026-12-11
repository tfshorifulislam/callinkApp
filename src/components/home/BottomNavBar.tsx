import { usePathname, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

import { AvatarBadge } from "./AvatarBadge";

/** Screens shown in the main pane. Status is the initial screen. */
export type HomeBottomTab =
  | "status"
  | "chat"
  | "contacts"
  | "profile"
  | "mutual";

type BottomNavBarProps = {
  activeTab: HomeBottomTab;
  unreadTotal: number;
  /** Unread incoming Mutual requests; badge hidden at zero/undefined. */
  mutualUnreadCount?: number;
  avatarUrl?: string | null;
  name: string;
  online: boolean;
  onSelectTab: (tab: HomeBottomTab) => void;
  onPost: () => void;
};

export const BottomNavBar = memo(function BottomNavBar({
  activeTab,
  unreadTotal,
  mutualUnreadCount,
  avatarUrl,
  name,
  online,
  onSelectTab,
  onPost,
}: BottomNavBarProps) {
  const theme = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  // Route is the source of truth on the Mutual page: this bar is also
  // rendered there, where no home-shell tab is current. Deriving the
  // active tab from the actual pathname prevents a stale/hardcoded
  // activeTab prop from highlighting the wrong icon.
  const effectiveActiveTab: HomeBottomTab =
    pathname === "/mutual" ? "mutual" : activeTab;
  const mutualActive = effectiveActiveTab === "mutual";
  const tabs: {
    id: HomeBottomTab;
    label: string;
    ios: string;
    android: string;
  }[] = [
    {
      id: "status",
      label: "Status",
      ios: "circle.dashed",
      android: "donut_large",
    },
    {
      id: "chat",
      label: "Chat",
      ios: "bubble.left.and.bubble.right.fill",
      android: "chat",
    },
  ];

  return (
    <View
      style={[
        styles.bar,
        { backgroundColor: theme.background, borderTopColor: theme.border },
      ]}
    >
      {tabs.map((item) => {
        const active = effectiveActiveTab === item.id;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => onSelectTab(item.id)}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <View
              style={[
                styles.iconWrap,
                active && {
                  backgroundColor: theme.backgroundSelected,
                  borderRadius: 999,
                },
              ]}
            >
              <SymbolView
                name={{
                  ios: item.ios as never,
                  android: item.android as never,
                  web: item.android as never,
                }}
                size={20}
                tintColor={active ? theme.text : theme.textSecondary}
              />
              {item.id === "chat" && unreadTotal > 0 ? (
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: theme.error,
                      borderColor: theme.background,
                    },
                  ]}
                >
                  <Text style={styles.badgeText}>
                    {unreadTotal > 99 ? "99+" : unreadTotal}
                  </Text>
                </View>
              ) : null}
            </View>
          </Pressable>
        );
      })}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Post"
        onPress={onPost}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View
          style={[styles.postButton, { backgroundColor: theme.primary }]}
        >
          <SymbolView
            name={{ ios: "plus", android: "add", web: "add" }}
            size={22}
            tintColor={theme.primaryForeground}
          />
        </View>
      </Pressable>

      {/* Mutual (moved from the Status header into the Contacts slot;
          Contacts itself is now reached from the Messages page). */}
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Mutual"
        accessibilityState={{ selected: mutualActive }}
        onPress={() => {
          if (!mutualActive) router.push("/mutual");
        }}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View
          style={[
            styles.iconWrap,
            mutualActive && {
              backgroundColor: theme.backgroundSelected,
              borderRadius: 999,
            },
          ]}
        >
          <SymbolView
            name={{
              ios: "person.2.fill",
              android: "people",
              web: "people",
            }}
            size={20}
            tintColor={mutualActive ? theme.text : theme.textSecondary}
          />
          {mutualUnreadCount !== undefined && mutualUnreadCount > 0 ? (
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: theme.error,
                  borderColor: theme.background,
                },
              ]}
            >
              <Text style={styles.badgeText}>
                {mutualUnreadCount > 99 ? "99+" : mutualUnreadCount}
              </Text>
            </View>
          ) : null}
        </View>
      </Pressable>

      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Profile"
        accessibilityState={{ selected: effectiveActiveTab === "profile" }}
        onPress={() => onSelectTab("profile")}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View
          style={[
            styles.iconWrap,
            effectiveActiveTab === "profile" && {
              backgroundColor: theme.backgroundSelected,
              borderRadius: 999,
            },
          ]}
        >
          <AvatarBadge uri={avatarUrl} name={name} size={26} online={online} />
        </View>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    alignItems: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    paddingBottom: 14,
    paddingHorizontal: 6,
    paddingTop: 14,
    minHeight: 68,
  },
  item: {
    alignItems: "center",
    flex: 1,
  },
  iconWrap: {
    alignItems: "center",
    borderRadius: 999,
    height: 36,
    justifyContent: "center",
    position: "relative",
    width: 52,
  },

  postButton: {
    alignItems: "center",
    borderRadius: 999,
    height: 36,
    justifyContent: "center",
    width: 52,
  },

  badge: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 2,
    height: 18,
    justifyContent: "center",
    minWidth: 18,
    paddingHorizontal: 4,
    position: "absolute",
    right: 2,
    top: -6,
  },
  badgeText: {
    color: "#FFFFFF",
    fontSize: 9,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.75,
  },
});
