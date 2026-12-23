import { FeedSkeleton } from "@/components/shared/SkeletonLayouts";
import { Colors } from "@/constants/theme";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { useTheme } from "@/hooks/use-theme";
import { AuthProvider, useAuth } from "@/providers/auth-provider";
import { ThemePreferenceProvider } from "@/providers/theme-preference-provider";
import { Provider } from 'react-redux';
import { store } from '@/store';
import {
  configurePushNotificationHandler,
  ensurePushRegistration,
  extractConversationIdFromResponse,
  extractPostDeepLinkFromResponse,
} from "@/services/notifications/push-notifications";
import * as Notifications from "expo-notifications";
import {
  DarkTheme,
  DefaultTheme,
  router,
  Stack,
  ThemeProvider,
  useRootNavigationState,
} from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

// Side-effect import: registers Notifee's module-level background event
// handler (incoming-call Reject/End from the notification shade) as
// early as possible in the bundle evaluation, so it exists even on a
// headless cold start before the authenticated (app) tree mounts.
import "@/services/calls/native-call-service";

configurePushNotificationHandler();

if (Platform.OS !== "web") {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
  SplashScreen.setOptions({ duration: 160, fade: true });
}

export default function RootLayout() {
  return (
    <ThemePreferenceProvider>
      <Provider store={store}>
        <ThemedRootLayout />
      </Provider>
    </ThemePreferenceProvider>
  );
}

function ThemedRootLayout() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === "dark";
  const palette = isDark ? Colors.dark : Colors.light;

  const navigationTheme = {
    ...(isDark ? DarkTheme : DefaultTheme),
    colors: {
      ...(isDark ? DarkTheme.colors : DefaultTheme.colors),
      primary: palette.primary,
      background: palette.background,
      card: palette.card,
      text: palette.text,
      border: palette.border,
      notification: palette.primary,
    },
  };

  return (
    <ThemeProvider value={navigationTheme}>
      <AuthProvider>
        <RootNavigator />
      </AuthProvider>
    </ThemeProvider>
  );
}

function RootNavigator() {
  const { isAuthenticated, isLoading } = useAuth();
  const colorScheme = useColorScheme();
  const theme = useTheme();
  const navigationState = useRootNavigationState();

  const [splashVisible, setSplashVisible] = useState(true);
  const handledNotifIdsRef = useRef<Set<string>>(new Set());

  // Hide native splash after authentication and navigation are ready.
  useEffect(() => {
    if (Platform.OS === "web" || isLoading || !navigationState?.key) {
      return;
    }

    let cancelled = false;

    void SplashScreen.hideAsync()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setSplashVisible(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isLoading, navigationState?.key]);

  // Handle notification taps.
  useEffect(() => {
    if (!isAuthenticated || Platform.OS === "web") return;

    const handleResponse = (
      response: Notifications.NotificationResponse | null,
    ) => {
      if (!response) return;

      const notifId = response.notification.request.identifier;

      if (handledNotifIdsRef.current.has(notifId)) return;

      const conversationId = extractConversationIdFromResponse(response);
      const postDeepLink = extractPostDeepLinkFromResponse(response);

      if (!conversationId && !postDeepLink) return;

      // Wait until navigation is ready.
      if (!navigationState?.key) return;

      // Bound the dedupe set: drop the oldest handled id once it grows
      // past 1,000 entries so long-lived sessions cannot leak memory.
      if (handledNotifIdsRef.current.size >= 1000) {
        const oldest = handledNotifIdsRef.current.values().next().value;
        if (oldest) handledNotifIdsRef.current.delete(oldest);
      }
      handledNotifIdsRef.current.add(notifId);

      try {
        Notifications.clearLastNotificationResponse();
      } catch {
        // Non-fatal
      }

      if (postDeepLink) {
        const now = String(Date.now());
        router.navigate({
          pathname: "/",
          params: {
            homeTab: "status",
            homeTabAt: now,
            focusStatusId: postDeepLink.postId,
            focusStatusAt: now,
            focusCommentId: postDeepLink.commentId ?? "",
          },
        } as never);
        return;
      }

      router.push(`/(app)/chat/${conversationId}` as never);
    };

    void Notifications.getLastNotificationResponseAsync()
      .then((last) => handleResponse(last))
      .catch(() => {});

    const sub = Notifications.addNotificationResponseReceivedListener((res) => {
      handleResponse(res);
    });

    return () => {
      sub.remove();
    };
  }, [isAuthenticated, navigationState?.key]);

  // Register push token when the app returns to foreground.
  useEffect(() => {
    if (!isAuthenticated || Platform.OS === "web") return;

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void ensurePushRegistration();
      }
    });

    return () => {
      appStateSub.remove();
    };
  }, [isAuthenticated]);

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <StatusBar
        style={
          splashVisible ? "light" : colorScheme === "dark" ? "light" : "dark"
        }
      />

      {isLoading ? (
        <SafeAreaView
          edges={["top"]}
          style={[styles.root, { backgroundColor: theme.background }]}
        >
          <FeedSkeleton />
        </SafeAreaView>
      ) : (
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.background },
          }}
        >
          <Stack.Protected guard={isAuthenticated}>
            <Stack.Screen name="(app)" />
          </Stack.Protected>

          <Stack.Protected guard={!isAuthenticated}>
            <Stack.Screen name="login" />
          </Stack.Protected>

          <Stack.Screen name="auth/callback" />
        </Stack>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
