import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

import { AvatarBadge } from "./AvatarBadge";

/** Screens shown in the main pane. Status is the initial screen. */
export type HomeBottomTab = "status" | "chat" | "contacts" | "profile";

type BottomNavBarProps = {
  activeTab: HomeBottomTab;
  unreadTotal: number;
  avatarUrl?: string | null;
  name: string;
  online: boolean;
  onSelectTab: (tab: HomeBottomTab) => void;
  onPost: () => void;
};

export function BottomNavBar({
  activeTab,
  unreadTotal,
  avatarUrl,
  name,
  online,
  onSelectTab,
  onPost,
}: BottomNavBarProps) {
  const theme = useTheme();
  const router = useRouter();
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
        const active = activeTab === item.id;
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
        accessibilityRole="button"
        accessibilityLabel="Mutual"
        onPress={() => router.push("/mutual")}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View style={styles.iconWrap}>
          <SymbolView
            name={{
              ios: "person.2.fill",
              android: "people",
              web: "people",
            }}
            size={20}
            tintColor={theme.textSecondary}
          />
        </View>
      </Pressable>

      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Profile"
        accessibilityState={{ selected: activeTab === "profile" }}
        onPress={() => onSelectTab("profile")}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View
          style={[
            styles.iconWrap,
            activeTab === "profile" && {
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
}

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
