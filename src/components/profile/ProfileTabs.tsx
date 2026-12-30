import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from "react-native";

import { withAlpha } from "@/constants/theme";
import { useTheme } from "@/hooks/use-theme";

export type ProfileTabKey = "posts" | "reposts" | "saved";

export interface ProfileTabsProps {
  activeTab: ProfileTabKey;
  showSavedTab: boolean;
  onSelectTab: (tab: ProfileTabKey) => void;
}

const INDICATOR_HEIGHT = 2;

type TabLayout = {
  x: number;
  width: number;
};

export const ProfileTabs = memo(function ProfileTabs({
  activeTab,
  showSavedTab,
  onSelectTab,
}: ProfileTabsProps) {
  const theme = useTheme();
  const [btnLayouts, setBtnLayouts] = useState<
    Partial<Record<ProfileTabKey, TabLayout>>
  >({});
  const [textLayouts, setTextLayouts] = useState<
    Partial<Record<ProfileTabKey, TabLayout>>
  >({});
  const indicatorLeft = useRef(new Animated.Value(0)).current;
  const indicatorWidth = useRef(new Animated.Value(0)).current;
  const hasMeasuredRef = useRef(false);

  const tabs = useMemo<{ key: ProfileTabKey; label: string }[]>(() => {
    const base: { key: ProfileTabKey; label: string }[] = [
      { key: "posts", label: "Posts" },
      { key: "reposts", label: "Reposts" },
    ];
    if (showSavedTab) {
      base.push({ key: "saved", label: "Saved" });
    }
    return base;
  }, [showSavedTab]);

  const activeBtnLayout = btnLayouts[activeTab];
  const activeTextLayout = textLayouts[activeTab];
  const activeLayout = useMemo<TabLayout | undefined>(() => {
    if (
      !activeBtnLayout ||
      !activeTextLayout ||
      activeBtnLayout.width <= 0 ||
      activeTextLayout.width <= 0
    ) {
      return undefined;
    }
    return {
      x: activeBtnLayout.x + activeTextLayout.x,
      width: activeTextLayout.width,
    };
  }, [activeBtnLayout, activeTextLayout]);

  useEffect(() => {
    if (!activeLayout || activeLayout.width <= 0) return;

    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      indicatorLeft.setValue(activeLayout.x);
      indicatorWidth.setValue(activeLayout.width);
      return;
    }

    Animated.parallel([
      Animated.spring(indicatorLeft, {
        toValue: activeLayout.x,
        damping: 26,
        mass: 0.8,
        stiffness: 280,
        useNativeDriver: false,
      }),
      Animated.spring(indicatorWidth, {
        toValue: activeLayout.width,
        damping: 26,
        mass: 0.8,
        stiffness: 280,
        useNativeDriver: false,
      }),
    ]).start();
  }, [activeLayout, indicatorLeft, indicatorWidth]);

  const handleBtnLayout = (key: ProfileTabKey) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    if (width <= 0) return;
    setBtnLayouts((prev) => {
      const existing = prev[key];
      if (existing && existing.x === x && existing.width === width) {
        return prev;
      }
      return { ...prev, [key]: { x, width } };
    });
  };

  const handleTextLayout = (key: ProfileTabKey) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    if (width <= 0) return;
    setTextLayouts((prev) => {
      const existing = prev[key];
      if (existing && existing.x === x && existing.width === width) {
        return prev;
      }
      return { ...prev, [key]: { x, width } };
    });
  };

  return (
    <View
      accessibilityRole="tablist"
      style={[
        styles.tabsRow,
        { borderBottomColor: withAlpha(theme.border, 0.7) },
      ]}
    >
      {tabs.map((tab) => {
        const isActive = tab.key === activeTab;
        return (
          <Pressable
            key={tab.key}
            onLayout={handleBtnLayout(tab.key)}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: isActive }}
            onPress={() => onSelectTab(tab.key)}
            style={({ pressed }) => [
              styles.tabBtn,
              pressed && styles.tabPressed,
            ]}
          >
            <Text
              numberOfLines={1}
              onLayout={handleTextLayout(tab.key)}
              style={[
                styles.tabLabel,
                {
                  color: isActive ? theme.text : theme.textSecondary,
                  fontWeight: isActive ? "600" : "500",
                },
              ]}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}

      {activeLayout && activeLayout.width > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.indicator,
            {
              backgroundColor: theme.text,
              left: indicatorLeft,
              width: indicatorWidth,
            },
          ]}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  tabsRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    paddingHorizontal: 12,
    position: "relative",
    width: "100%",
  },
  tabBtn: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 44,
    minWidth: 0,
    paddingVertical: 11,
  },
  tabPressed: {
    opacity: 0.65,
  },
  tabLabel: {
    fontSize: 14.5,
    letterSpacing: -0.15,
    lineHeight: 20,
    textAlign: "center",
  },
  indicator: {
    borderRadius: 999,
    bottom: 0,
    height: INDICATOR_HEIGHT,
    position: "absolute",
  },
});
