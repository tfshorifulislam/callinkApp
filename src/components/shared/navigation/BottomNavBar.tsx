import { usePathname } from "expo-router";
import { SymbolView } from "expo-symbols";
import { memo, useEffect, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

import { AvatarBadge } from "@/components/shared/avatars/AvatarBadge";
import { useNavBarState } from "./NavBarVisibility";

/** Screens shown in the main pane. Status is the initial screen.
 *  Bottom bar renders five icons: Status, Reels, Post (action),
 *  Message ("chat"), Profile. "mutual" remains in the union only as
 *  the Mutual page's active-state marker (no tab highlights there);
 *  Mutual is reached from the app header instead. */
export type HomeBottomTab =
  | "status"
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
  onSelectTab: (tab: HomeBottomTab) => void;
  onPost: () => void;
};

export const BottomNavBar = memo(function BottomNavBar({
  activeTab,
  unreadTotal,
  avatarUrl,
  name,
  online,
  onSelectTab,
  onPost,
}: BottomNavBarProps) {
  const theme = useTheme();
  const pathname = usePathname();
  // Scroll-aware show/hide frame (shared mechanism, see
  // NavBarVisibility): present only under NavBarVisibilityProvider,
  // which wraps the app shell; without it the bar renders plain.
  const navState = useNavBarState();
  // Interactivity follows the hide/show animation: once the bar is
  // mostly slid away it stops taking touches (and leaves the
  // accessibility tree) instead of intercepting input off-screen.
  const [navInteractive, setNavInteractive] = useState(true);
  useEffect(() => {
    if (!navState) return undefined;
    const listenerId = navState.hiddenProgress.addListener(({ value }) => {
      const nextInteractive = value < 0.5;
      setNavInteractive((prev) =>
        prev === nextInteractive ? prev : nextInteractive
      );
    });
    return () => navState.hiddenProgress.removeListener(listenerId);
  }, [navState]);
  // Route is the source of truth on the Mutual page: this bar is also
  // rendered there, where no home-shell tab is current. Deriving the
  // active tab from the actual pathname prevents a stale/hardcoded
  // activeTab prop from highlighting the wrong icon.
  const effectiveActiveTab: HomeBottomTab =
    pathname === "/mutual" ? "mutual" : activeTab;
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
      id: "reels",
      label: "Reels",
      ios: "clapperboard.fill",
      android: "movie",
    },
  ];

  const bar = (
    <View
      onLayout={
        navState
          ? (event) =>
              navState.setBarHeight(event.nativeEvent.layout.height)
          : undefined
      }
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

      {/* Message tab (internal id "chat" kept for routing compatibility). */}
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
            effectiveActiveTab === "chat" && {
              backgroundColor: theme.backgroundSelected,
              borderRadius: 999,
            },
          ]}
        >
          <SymbolView
            name={{
              ios: "bubble.left.and.bubble.right.fill",
              android: "chat",
              web: "chat",
            }}
            size={20}
            tintColor={
              effectiveActiveTab === "chat" ? theme.text : theme.textSecondary
            }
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

  if (!navState) {
    return bar;
  }

  const { hiddenProgress, barHeight } = navState;
  return (
    <Animated.View
      pointerEvents={navInteractive ? "auto" : "none"}
      accessibilityElementsHidden={!navInteractive}
      importantForAccessibility={
        navInteractive ? "auto" : "no-hide-descendants"
      }
      style={[
        styles.frame,
        {
          height: Animated.multiply(
            barHeight,
            hiddenProgress.interpolate({
              inputRange: [0, 1],
              outputRange: [1, 0],
              extrapolate: "clamp",
            })
          ),
        },
      ]}
    >
      <Animated.View
        style={{
          transform: [
            { translateY: Animated.multiply(barHeight, hiddenProgress) },
          ],
        }}
      >
        {bar}
      </Animated.View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  frame: {
    overflow: "hidden",
  },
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
    height: 44,
    justifyContent: "center",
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
    height: 20,
    justifyContent: "center",
    minWidth: 20,
    paddingHorizontal: 4,
    position: "absolute",
    right: 2,
    top: -6,
  },
  badgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "700",
  },
  pressed: {
    opacity: 0.75,
  },
});
