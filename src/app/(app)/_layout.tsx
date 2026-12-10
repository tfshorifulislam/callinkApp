import { Stack } from 'expo-router';

import { CallOverlay } from '@/components/call/CallOverlay';
import { GroupCallOverlay } from '@/components/call/GroupCallOverlay';
import { CallProvider } from '@/providers/call-provider';
import { E2eeProvider } from '@/providers/e2ee-provider';
import { NotificationsProvider } from '@/providers/notifications-provider';

export default function AppLayout() {
  return (
    <NotificationsProvider>
      <E2eeProvider>
        <CallProvider>
          <Stack screenOptions={{ headerShown: false }} />
          <CallOverlay />
          <GroupCallOverlay />
        </CallProvider>
      </E2eeProvider>
    </NotificationsProvider>
  );
}
