import { Stack } from 'expo-router';

import { CallOverlay } from '@/components/call/CallOverlay';
import { GroupCallOverlay } from '@/components/call/GroupCallOverlay';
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
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="index" options={{ animation: 'none' }} />
              <Stack.Screen
                name="mutual"
                options={{ animation: 'none', gestureEnabled: false }}
              />
            </Stack>
            <CallOverlay />
            <GroupCallOverlay />
          </CallProvider>
        </E2eeProvider>
      </MutualUnreadProvider>
    </NotificationsProvider>
  );
}
