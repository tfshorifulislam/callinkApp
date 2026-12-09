import { SymbolView } from "expo-symbols";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Brand } from "@/constants/brand";

import { AvatarBadge } from "./AvatarBadge";

/** Screens shown in the main pane. Status is the initial screen. */
export type HomeBottomTab = "status" | "chat" | "contacts";

type BottomNavBarProps = {
  activeTab: HomeBottomTab;
  unreadTotal: number;
  avatarUrl?: string | null;
  name: string;
  online: boolean;
  onSelectTab: (tab: HomeBottomTab) => void;
  onPost: () => void;
  onProfile: () => void;
};

const BAR_BACKGROUND = Brand.colors.primaryForegroundDark; // #17232C (Dark)
const BAR_BORDER = Brand.colors.primaryForeground; // #273A48 (Secondary)
const INACTIVE_ICON = "#94A3B8"; // slate-400 — subtle neutral on #17232C
const ACTIVE_INDICATOR = "rgba(191, 213, 53, 0.16)"; // #BFD535 at low opacity

export function BottomNavBar({
  activeTab,
  unreadTotal,
  avatarUrl,
  name,
  online,
  onSelectTab,
  onPost,
  onProfile,
}: BottomNavBarProps) {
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
        { backgroundColor: BAR_BACKGROUND, borderTopColor: BAR_BORDER },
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
                active && styles.activeIndicator,
              ]}
            >
              <SymbolView
                name={{
                  ios: item.ios as never,
                  android: item.android as never,
                  web: item.android as never,
                }}
                size={20}
                tintColor={active ? Brand.colors.primary : INACTIVE_ICON}
              />
              {item.id === "chat" && unreadTotal > 0 ? (
                <View style={styles.badge}>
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
        <View style={styles.postButton}>
          <SymbolView
            name={{ ios: "plus", android: "add", web: "add" }}
            size={22}
            tintColor={Brand.colors.primaryForeground}
          />
        </View>
      </Pressable>

      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Contacts"
        accessibilityState={{ selected: activeTab === "contacts" }}
        onPress={() => onSelectTab("contacts")}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View
          style={[
            styles.iconWrap,
            activeTab === "contacts" && styles.activeIndicator,
          ]}
        >
          <SymbolView
            name={{
              ios: "person.2.fill",
              android: "people",
              web: "people",
            }}
            size={20}
            tintColor={
              activeTab === "contacts" ? Brand.colors.primary : INACTIVE_ICON
            }
          />
        </View>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Profile"
        onPress={onProfile}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View style={styles.iconWrap}>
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
    paddingBottom: 10,
    paddingHorizontal: 6,
    paddingTop: 10,
  },
  item: {
    alignItems: "center",
    flex: 1,
  },
  iconWrap: {
    alignItems: "center",
    // Fully rounded pill in every state so the indicator shape is
    // identical whether active or inactive, and across re-renders.
    borderRadius: 999,
    height: 30,
    justifyContent: "center",
    position: "relative",
    width: 48,
  },
  activeIndicator: {
    backgroundColor: ACTIVE_INDICATOR,
    borderRadius: 999,
  },
  postButton: {
    alignItems: "center",
    backgroundColor: Brand.colors.primary,
    borderRadius: 999,
    height: 30,
    justifyContent: "center",
    width: 48,
  },
  badge: {
    alignItems: "center",
    backgroundColor: "#DC2626",
    borderRadius: 999,
    borderColor: BAR_BACKGROUND,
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
