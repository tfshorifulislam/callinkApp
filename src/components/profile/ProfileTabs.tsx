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

export const ProfileTabs = memo(function ProfileTabs({
  activeTab,
  showSavedTab,
  onSelectTab,
}: ProfileTabsProps) {
  const theme = useTheme();
  const [rowWidth, setRowWidth] = useState(0);
  const translateX = useRef(new Animated.Value(0)).current;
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

  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.key === activeTab),
  );
  const tabWidth = rowWidth > 0 ? rowWidth / tabs.length : 0;

  useEffect(() => {
    if (tabWidth <= 0) return;
    const targetX = activeIndex * tabWidth;
    if (!hasMeasuredRef.current) {
      hasMeasuredRef.current = true;
      translateX.setValue(targetX);
      return;
    }
    Animated.spring(translateX, {
      toValue: targetX,
      damping: 26,
      mass: 0.8,
      stiffness: 280,
      useNativeDriver: true,
    }).start();
  }, [activeIndex, tabWidth, translateX]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const nextWidth = e.nativeEvent.layout.width;
    if (nextWidth > 0 && nextWidth !== rowWidth) {
      setRowWidth(nextWidth);
    }
  };

  return (
    <View
      onLayout={handleLayout}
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

      {tabWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.indicator,
            {
              width: tabWidth,
              backgroundColor: theme.text,
              transform: [{ translateX }],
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
    position: "relative",
    width: "100%",
  },
  tabBtn: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 44,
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
    left: 0,
    position: "absolute",
  },
});
