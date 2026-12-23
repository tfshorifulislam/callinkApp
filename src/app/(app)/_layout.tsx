import { Stack } from 'expo-router';

import { CallOverlay } from '@/components/message/calls/CallOverlay';
import { GroupCallOverlay } from '@/components/message/calls/GroupCallOverlay';
import { ForegroundMessageToast } from '@/components/shared/notifications/ForegroundMessageToast';
import { NavBarVisibilityProvider } from '@/components/shared/navigation/NavBarVisibility';
import { CallProvider } from '@/providers/call-provider';
import { E2eeProvider } from '@/providers/e2ee-provider';
import { MutualUnreadProvider } from '@/providers/mutual-unread-provider';
import { NotificationsProvider } from '@/providers/notifications-provider';

export default function AppLayout() {
  return (
    <NotificationsProvider>
      <MutualUnreadProvider>
        <E2eeProvider>
          <CallProvider>
            {/* index/mutual use animation 'none' so bottom-tab journeys to
                Mutual/Profile switch instantly like Status/Messages pane
                switches, with no distracting horizontal slide. The Mutual
                screen also owns horizontal gestures itself (main-page and
                internal-tab swipes), so the native edge-swipe-back is off. */}
            {/* Scroll-aware bottom navbar visibility, shared by the
                home shell panes and the Mutual page. */}
            <NavBarVisibilityProvider>
              <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="index" options={{ animation: 'none' }} />
              <Stack.Screen
                name="mutual"
                options={{ animation: 'none', gestureEnabled: false }}
              />
              {/* Utility screens pushed from the shell: short fade instead
                  of the default slide (tab-like responsiveness). Chat
                  detail keeps its native slide (drill-in pattern). */}
              <Stack.Screen name="notifications" options={{ animation: 'fade' }} />
              <Stack.Screen
                name="create-post"
                options={{ animation: 'slide_from_bottom', gestureEnabled: false }}
              />
              <Stack.Screen name="settings" options={{ animation: 'fade' }} />
              <Stack.Screen name="status-search" options={{ animation: 'fade' }} />
              <Stack.Screen name="dashboard" options={{ animation: 'fade' }} />
              <Stack.Screen name="run-ad" options={{ animation: 'fade' }} />
              <Stack.Screen name="monetization" options={{ animation: 'fade' }} />
              <Stack.Screen name="verified-profile" options={{ animation: 'fade' }} />
              <Stack.Screen name="wallet" options={{ animation: 'fade' }} />
              <Stack.Screen name="withdrawal" options={{ animation: 'fade' }} />
              <Stack.Screen
                name="wallet-transactions"
                options={{ animation: 'fade' }}
              />
              <Stack.Screen name="subscription" options={{ animation: 'fade' }} />
              <Stack.Screen name="deposit" options={{ animation: 'fade' }} />
              <Stack.Screen name="deposit-history" options={{ animation: 'fade' }} />
              <Stack.Screen name="verification-payment" options={{ animation: 'fade' }} />
              </Stack>
            </NavBarVisibilityProvider>
            <CallOverlay />
            <GroupCallOverlay />
            <ForegroundMessageToast />
          </CallProvider>
        </E2eeProvider>
      </MutualUnreadProvider>
    </NotificationsProvider>
  );
}
