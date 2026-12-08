import * as Notifications from 'expo-notifications';
import {
  DarkTheme,
  DefaultTheme,
  router,
  Stack,
  ThemeProvider,
  useRootNavigationState,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, View } from 'react-native';

import { CallinkSplash } from '@/components/splash/callink-splash';
import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useTheme } from '@/hooks/use-theme';
import { AuthProvider, useAuth } from '@/providers/auth-provider';
import { ThemePreferenceProvider } from '@/providers/theme-preference-provider';
import {
  configurePushNotificationHandler,
  ensurePushRegistration,
  extractConversationIdFromResponse,
} from '@/services/notifications/push-notifications';

configurePushNotificationHandler();

if (Platform.OS !== 'web') {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
  SplashScreen.setOptions({ duration: 160, fade: true });
}

export default function RootLayout() {
  return (
    <ThemePreferenceProvider>
      <ThemedRootLayout />
    </ThemePreferenceProvider>
  );
}

function ThemedRootLayout() {
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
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

  const handleSplashFinish = useCallback(() => {
    setSplashVisible(false);
  }, []);

  useEffect(() => {
    if (!isAuthenticated || Platform.OS === 'web') return;

    const handleResponse = (response: Notifications.NotificationResponse | null) => {
      if (!response) return;
      const notifId = response.notification.request.identifier;
      if (handledNotifIdsRef.current.has(notifId)) return;
      const conversationId = extractConversationIdFromResponse(response);
      if (!conversationId) return;
      // Navigation not mounted yet (cold start) — leave the response in place;
      // this effect re-runs once navigationState.key becomes available.
      if (!navigationState?.key) return;
      handledNotifIdsRef.current.add(notifId);
      // Clear so the same tap isn't re-navigated on the next cold start.
      try {
        Notifications.clearLastNotificationResponse();
      } catch {
        // Non-fatal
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

  // If notification permission is granted later (system settings) but no
  // push token was ever registered, register it when the app foregrounds.
  useEffect(() => {
    if (!isAuthenticated || Platform.OS === 'web') return;
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void ensurePushRegistration();
    });
    return () => {
      appStateSub.remove();
    };
  }, [isAuthenticated]);

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <StatusBar
        style={splashVisible ? 'light' : colorScheme === 'dark' ? 'light' : 'dark'}
      />
      {isLoading ? (
        <View style={styles.loading} />
      ) : (
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.background },
          }}>
          <Stack.Protected guard={isAuthenticated}>
            <Stack.Screen name="(app)" />
          </Stack.Protected>
          <Stack.Protected guard={!isAuthenticated}>
            <Stack.Screen name="login" />
          </Stack.Protected>
          <Stack.Screen name="auth/callback" />
        </Stack>
      )}
      {splashVisible ? <CallinkSplash ready={!isLoading} onFinish={handleSplashFinish} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
  loading: {
    flex: 1,
    backgroundColor: Colors.dark.background,
  },
});
