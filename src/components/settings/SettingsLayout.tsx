import { useRouter } from "expo-router";
import { ArrowLeft, ChevronRight } from "lucide-react-native";
import { type ComponentRef, type ReactNode, type RefObject } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useTheme } from "@/hooks/use-theme";

export interface SettingsScreenShellProps {
  title: string;
  headerRight?: ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  scrollRef?: RefObject<ComponentRef<typeof ScrollView> | null>;
  children: ReactNode;
}

/**
 * Shared Threads-inspired scaffold for the root Settings menu and all nested
 * settings sub-screens: safe area, minimal back header, and scrollable body.
 */
export function SettingsScreenShell({
  title,
  headerRight,
  contentContainerStyle,
  scrollRef,
  children,
}: SettingsScreenShellProps) {
  const theme = useTheme();
  const router = useRouter();

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      <View style={[styles.header, { borderBottomColor: theme.border }]}>
        <View style={styles.headerSideLeft}>
          <Pressable
            accessibilityLabel="Go back"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => router.back()}
            style={({ pressed }) => [
              styles.backButton,
              pressed && styles.pressed,
            ]}
          >
            <ArrowLeft size={21} color={theme.text} strokeWidth={1.9} />
          </Pressable>
        </View>

        <Text numberOfLines={1} style={[styles.title, { color: theme.text }]}>
          {title}
        </Text>

        <View style={styles.headerSideRight}>{headerRight ?? null}</View>
      </View>

      <KeyboardAvoidingView
        style={styles.keyboardWrap}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.body, contentContainerStyle]}
        >
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export interface SettingsMenuRowProps {
  icon: ReactNode;
  title: string;
  description: string;
  onPress: () => void;
  showDivider?: boolean;
}

/**
 * Minimal clickable navigation row used on the main Edit Profile & Settings
 * menu screen.
 */
export function SettingsMenuRow({
  icon,
  title,
  description,
  onPress,
  showDivider = true,
}: SettingsMenuRowProps) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuRow,
        pressed && { backgroundColor: theme.backgroundElement },
      ]}
    >
      <View style={styles.menuRowInner}>
        <View
          style={[
            styles.menuIconWrap,
            { backgroundColor: theme.backgroundElement },
          ]}
        >
          {icon}
        </View>

        <View style={styles.menuTextCol}>
          <Text numberOfLines={1} style={[styles.menuTitle, { color: theme.text }]}>
            {title}
          </Text>
          <Text
            numberOfLines={2}
            style={[styles.menuDescription, { color: theme.textSecondary }]}
          >
            {description}
          </Text>
        </View>

        <ChevronRight
          size={18}
          color={theme.textSecondary}
          strokeWidth={1.85}
        />
      </View>

      {showDivider ? (
        <View
          style={[styles.menuDivider, { backgroundColor: theme.border }]}
        />
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  header: {
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "space-between",
    minHeight: 50,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  headerSideLeft: {
    alignItems: "flex-start",
    flex: 1,
    justifyContent: "center",
  },
  headerSideRight: {
    alignItems: "flex-end",
    flex: 1,
    justifyContent: "center",
  },
  backButton: {
    alignItems: "center",
    borderRadius: 18,
    height: 36,
    justifyContent: "center",
    marginLeft: -8,
    width: 36,
  },
  title: {
    fontSize: 16,
    fontWeight: "600",
    letterSpacing: -0.2,
    textAlign: "center",
  },
  body: {
    paddingBottom: 32,
  },
  pressed: {
    opacity: 0.6,
  },
  menuRow: {
    width: "100%",
  },
  menuRowInner: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuIconWrap: {
    alignItems: "center",
    borderRadius: 10,
    flexShrink: 0,
    height: 38,
    justifyContent: "center",
    width: 38,
  },
  menuTextCol: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  menuTitle: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  menuDescription: {
    fontSize: 13,
    lineHeight: 18,
  },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 68,
    opacity: 0.6,
  },
  keyboardWrap: {
    flex: 1,
  },
});
