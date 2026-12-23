import { useRouter } from 'expo-router';
import { useCallback } from 'react';

import { StatusComposerModal } from '@/components/home/StatusComposerModal';

export default function CreatePostScreen() {
  const router = useRouter();

  const handleClose = useCallback(() => {
    router.back();
  }, [router]);

  const handleStatusPosted = useCallback(() => {
    router.replace({
      pathname: '/(app)' as never,
      params: {
        homeTab: 'status',
        homeTabAt: String(Date.now()),
        statusRefreshAt: String(Date.now()),
      },
    });
  }, [router]);

  return (
    <StatusComposerModal
      visible
      asScreen
      onClose={handleClose}
      onStatusPosted={handleStatusPosted}
    />
  );
}
