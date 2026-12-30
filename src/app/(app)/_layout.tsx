import { Stack, usePathname } from "expo-router";
import { StyleSheet, View } from "react-native";

import { CallOverlay } from "@/components/message/calls/CallOverlay";
import { GroupCallOverlay } from "@/components/message/calls/GroupCallOverlay";
import { OfflineScreen } from "@/components/shared/OfflineScreen";
import { ForegroundMessageToast } from "@/components/shared/notifications/ForegroundMessageToast";
import { useTheme } from "@/hooks/use-theme";
import { CallProvider } from "@/providers/call-provider";
import { E2eeProvider } from "@/providers/e2ee-provider";
import { NotificationsProvider } from "@/providers/notifications-provider";
import { useConnectivity } from "@/services/network/connectivity";
import { shouldShowFullScreenOffline } from "@/services/network/offline-routing";


export default function AppLayout() {
  const theme = useTheme();
  const pathname = usePathname();
  const { isOffline } = useConnectivity();
  const showFullScreenOffline = shouldShowFullScreenOffline({
    isOffline,
    pathname,
  });

  return (
    <NotificationsProvider>
      <E2eeProvider>
        <CallProvider>
            {/* index/mutual use animation 'none' so bottom-tab journeys to
                Mutual/Profile switch instantly like Status/Messages pane
                switches, with no distracting horizontal slide. The Mutual
                screen also owns horizontal gestures itself (main-page and
                internal-tab swipes), so the native edge-swipe-back is off. */}
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: theme.background },
              }}
            >
              <Stack.Screen name="index" options={{ animation: "none" }} />
              <Stack.Screen
                name="mutual"
                options={{ animation: "none", gestureEnabled: false }}
              />
              {/* Utility screens pushed from the shell: short fade instead
                  of the default slide (tab-like responsiveness). Chat
                  detail keeps its native slide (drill-in pattern). */}
              <Stack.Screen
                name="post-comments"
                options={{ animation: "slide_from_right" }}
              />
              <Stack.Screen
                name="notifications"
                options={{ animation: "fade" }}
              />
              <Stack.Screen
                name="create-post"
                options={{
                  animation: "slide_from_bottom",
                  gestureEnabled: false,
                }}
              />
              <Stack.Screen name="settings" options={{ animation: "fade" }} />
              <Stack.Screen
                name="status-search"
                options={{ animation: "fade" }}
              />
              <Stack.Screen
                name="space/[id]"
                options={{ animation: "slide_from_right" }}
              />
              <Stack.Screen
                name="space-picker"
                options={{ animation: "slide_from_bottom" }}
              />
              <Stack.Screen name="hashtag" options={{ animation: "fade" }} />
              <Stack.Screen name="dashboard" options={{ animation: "fade" }} />
              <Stack.Screen name="block-users" options={{ animation: "fade" }} />
              <Stack.Screen name="run-ad" options={{ animation: "fade" }} />
              <Stack.Screen
                name="monetization"
                options={{ animation: "fade" }}
              />
              <Stack.Screen
                name="verified-profile"
                options={{ animation: "fade" }}
              />
              <Stack.Screen name="wallet" options={{ animation: "fade" }} />
              <Stack.Screen name="withdrawal" options={{ animation: "fade" }} />
              <Stack.Screen
                name="wallet-transactions"
                options={{ animation: "fade" }}
              />
              <Stack.Screen
                name="subscription"
                options={{ animation: "fade" }}
              />
              <Stack.Screen name="deposit" options={{ animation: "fade" }} />
              <Stack.Screen
                name="deposit-history"
                options={{ animation: "fade" }}
              />
              <Stack.Screen
                name="verification-payment"
                options={{ animation: "fade" }}
              />
            </Stack>
            {showFullScreenOffline ? (
              <View style={[StyleSheet.absoluteFill, styles.offlineOverlay]}>
                <OfflineScreen />
              </View>
            ) : null}
            <CallOverlay />
            <GroupCallOverlay />
            <ForegroundMessageToast />
          </CallProvider>
        </E2eeProvider>
    </NotificationsProvider>
  );
}

const styles = StyleSheet.create({
  offlineOverlay: {
    zIndex: 9999,
  },
});
