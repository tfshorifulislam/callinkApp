import { usePathname } from "expo-router";
import { House, Play, Search, Send, type LucideIcon } from "lucide-react-native";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Colors, withAlpha } from "@/constants/theme";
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
};

export const BottomNavBar = memo(function BottomNavBar({
  activeTab,
  unreadTotal,
  avatarUrl,
  name,
  online,
  visible = true,
  onSelectTab,
}: BottomNavBarProps) {
  const theme = useTheme();
  const pathname = usePathname();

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

  if (!visible) {
    return null;
  }

  return (
    <View
      style={[
        styles.outerWrap,
        { backgroundColor: theme.background },
      ]}
    >
      <View
        style={[
          styles.bar,
          {
            backgroundColor: theme.card,
            borderColor: withAlpha(theme.border, 0.85),
            shadowColor: theme.shadow,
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
              <View
                style={[
                  styles.iconWrap,
                  {
                    backgroundColor: active
                      ? withAlpha(theme.primary, 0.14)
                      : "transparent",
                  },
                ]}
              >
                <TabIcon
                  size={22}
                  color={active ? theme.primary : theme.textSecondary}
                  fill={
                    active && item.filledWhenActive ? theme.primary : "none"
                  }
                  strokeWidth={active ? 2.2 : 1.75}
                />
              </View>
            </Pressable>
          );
        })}

        {/* Message tab */}
        <Pressable
          accessibilityRole="tab"
          accessibilityLabel="Message"
          accessibilityState={{ selected: effectiveActiveTab === "chat" }}
          onPress={() => onSelectTab("chat")}
          style={({ pressed }) => [styles.item, pressed && styles.pressed]}
        >
          <View
            style={[
              styles.iconWrap,
              {
                backgroundColor:
                  effectiveActiveTab === "chat"
                    ? withAlpha(theme.primary, 0.14)
                    : "transparent",
              },
            ]}
          >
            <Send
              size={22}
              color={
                effectiveActiveTab === "chat"
                  ? theme.primary
                  : theme.textSecondary
              }
              fill={effectiveActiveTab === "chat" ? theme.primary : "none"}
              strokeWidth={effectiveActiveTab === "chat" ? 2.1 : 1.75}
            />
            {unreadTotal > 0 ? (
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: theme.error,
                    borderColor: theme.card,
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
          accessibilityLabel="Search"
          accessibilityState={{ selected: effectiveActiveTab === "search" }}
          onPress={() => onSelectTab("search")}
          style={({ pressed }) => [styles.item, pressed && styles.pressed]}
        >
          <View
            style={[
              styles.iconWrap,
              {
                backgroundColor:
                  effectiveActiveTab === "search"
                    ? withAlpha(theme.primary, 0.14)
                    : "transparent",
              },
            ]}
          >
            <Search
              size={22}
              color={
                effectiveActiveTab === "search"
                  ? theme.primary
                  : theme.textSecondary
              }
              strokeWidth={effectiveActiveTab === "search" ? 2.2 : 1.75}
            />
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
              {
                backgroundColor:
                  effectiveActiveTab === "profile"
                    ? withAlpha(theme.primary, 0.14)
                    : "transparent",
              },
            ]}
          >
            <View
              style={[
                styles.profileRing,
                {
                  borderColor:
                    effectiveActiveTab === "profile"
                      ? theme.primary
                      : withAlpha(theme.border, 0.6),
                },
              ]}
            >
              <AvatarBadge
                uri={avatarUrl}
                name={name}
                size={22}
                online={online}
              />
            </View>
          </View>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  outerWrap: {
    paddingBottom: 4,
    paddingHorizontal: 14,
    paddingTop: 6,
  },
  bar: {
    alignItems: "center",
    borderRadius: 24,
    borderWidth: 1,
    elevation: 6,
    flexDirection: "row",
    height: 54,
    paddingHorizontal: 6,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
  },
  item: {
    alignItems: "center",
    flex: 1,
    height: 44,
    justifyContent: "center",
  },
  iconWrap: {
    alignItems: "center",
    borderRadius: 18,
    height: 36,
    justifyContent: "center",
    overflow: "hidden",
    position: "relative",
    width: 46,
  },
  profileRing: {
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1.5,
    height: 27,
    justifyContent: "center",
    width: 27,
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
    top: 1,
  },
  badgeText: {
    color: Colors.light.onMedia,
    fontSize: 10,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.82,
    transform: [{ scale: 0.94 }],
  },
});
