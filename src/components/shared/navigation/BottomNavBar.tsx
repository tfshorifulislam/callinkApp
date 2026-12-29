import { usePathname } from "expo-router";
import { House, Play, Plus, Send, type LucideIcon } from "lucide-react-native";
import { memo, useEffect, useRef } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Colors } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";

/** Screens shown in the main pane. Status is the initial screen.
 *  Bottom bar renders five icons: Status, Search, Post (action),
 *  Message ("chat"), Profile. "mutual" remains in the union only as
 *  the Mutual page's active-state marker (no tab highlights there);
 *  Mutual is reached from the app header instead. */
export type HomeBottomTab =
  | "status"
  | "search"
  | "reels"
  | "chat"
  | "contacts"
  | "profile"
  | "mutual";

type BottomNavBarProps = {
  activeTab: HomeBottomTab;
  unreadTotal: number;
  avatarUrl?: string | null;
  name: string;
  online: boolean;
  visible?: boolean;
  onSelectTab: (tab: HomeBottomTab) => void;
  onPost: () => void;
};

const BAR_CONTENT_HEIGHT = 58;

export const BottomNavBar = memo(function BottomNavBar({
  activeTab,
  unreadTotal,
  avatarUrl,
  name,
  online,
  visible = true,
  onSelectTab,
  onPost,
}: BottomNavBarProps) {
  const theme = useTheme();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const hideOffset = BAR_CONTENT_HEIGHT + insets.bottom;
  const anim = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: visible ? 1 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
  }, [anim, visible]);

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [hideOffset, 0],
  });

  // Derive active tab from the actual Expo Router pathname so dedicated
  // routes (e.g. /mutual, /status-search) never inherit a stale tab.
  const effectiveActiveTab: HomeBottomTab | null =
    pathname === "/mutual"
      ? "mutual"
      : pathname === "/status-search"
        ? "search"
        : pathname === "/reels"
          ? "reels"
          : pathname === "/"
            ? activeTab
            : null;
  const tabs: {
    id: HomeBottomTab;
    label: string;
    Icon: LucideIcon;
    filledWhenActive: boolean;
  }[] = [
    {
      id: "status",
      label: "Status",
      Icon: House,
      filledWhenActive: true,
    },
    {
      id: "reels",
      label: "Reels",
      Icon: Play,
      filledWhenActive: false,
    },
  ];

  return (
    <Animated.View
      pointerEvents={visible ? "auto" : "none"}
      style={[
        styles.bar,
        {
          backgroundColor: theme.background,
          paddingBottom: 10 + insets.bottom,
          opacity: anim,
          transform: [{ translateY }],
        },
      ]}
    >
      {tabs.map((item) => {
        const active = effectiveActiveTab === item.id;
        const TabIcon = item.Icon;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => onSelectTab(item.id)}
            style={({ pressed }) => [styles.item, pressed && styles.pressed]}
          >
            <View style={styles.iconWrap}>
              <TabIcon
                size={24}
                color={active ? theme.text : theme.textSecondary}
                fill={active && item.filledWhenActive ? theme.text : "none"}
                strokeWidth={active ? 2.4 : 1.8}
              />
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
        <View style={[styles.postIconCircle, { backgroundColor: theme.primary }]}>
          <Plus
            size={20}
            color={theme.primaryForeground}
            strokeWidth={2.5}
          />
        </View>
      </Pressable>

      {/* Message tab (internal id "chat" kept for routing compatibility). */}
      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Message"
        accessibilityState={{ selected: effectiveActiveTab === "chat" }}
        onPress={() => onSelectTab("chat")}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View style={styles.iconWrap}>
          <Send
            size={24}
            color={
              effectiveActiveTab === "chat" ? theme.text : theme.textSecondary
            }
            fill={effectiveActiveTab === "chat" ? theme.text : "none"}
            strokeWidth={effectiveActiveTab === "chat" ? 2.2 : 1.8}
          />
          {unreadTotal > 0 ? (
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

      <Pressable
        accessibilityRole="tab"
        accessibilityLabel="Profile"
        accessibilityState={{ selected: effectiveActiveTab === "profile" }}
        onPress={() => onSelectTab("profile")}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <View
          style={[
            styles.profileRing,
            {
              borderColor:
                effectiveActiveTab === "profile" ? theme.text : "transparent",
            },
          ]}
        >
          <AvatarBadge uri={avatarUrl} name={name} size={24} online={online} />
        </View>
      </Pressable>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  bar: {
    alignItems: "center",
    bottom: 0,
    flexDirection: "row",
    left: 0,
    minHeight: 54,
    paddingHorizontal: 8,
    paddingTop: 8,
    position: "absolute",
    right: 0,
  },
  item: {
    alignItems: "center",
    flex: 1,
    height: 40,
    justifyContent: "center",
  },
  iconWrap: {
    alignItems: "center",
    height: 28,
    justifyContent: "center",
    position: "relative",
    width: 28,
  },
  postIconCircle: {
    alignItems: "center",
    borderRadius: 999,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  profileRing: {
    alignItems: "center",
    borderRadius: 15,
    borderWidth: 1.5,
    height: 30,
    justifyContent: "center",
    width: 30,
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
    right: -8,
    top: -5,
  },
  badgeText: {
    color: Colors.light.onMedia,
    fontSize: 10,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.6,
  },
});
