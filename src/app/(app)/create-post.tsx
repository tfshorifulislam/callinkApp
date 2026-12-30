import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';

import { StatusComposerModal } from '@/components/home/StatusComposerModal';
import type { SpaceSummary } from '@/types/chat';

export default function CreatePostScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    spaceId?: string;
    spaceName?: string;
    returnToSpace?: string;
  }>();

  const initialSpace = useMemo<SpaceSummary | null>(() => {
    if (
      typeof params.spaceId === 'string' &&
      params.spaceId.trim() &&
      typeof params.spaceName === 'string' &&
      params.spaceName.trim()
    ) {
      return { id: params.spaceId.trim(), name: params.spaceName.trim() };
    }
    return null;
  }, [params.spaceId, params.spaceName]);

  const handleClose = useCallback(() => {
    router.back();
  }, [router]);

  const handleStatusPosted = useCallback(() => {
    if (params.returnToSpace === '1') {
      router.back();
      return;
    }
    router.replace({
      pathname: '/(app)' as never,
      params: {
        homeTab: 'status',
        homeTabAt: String(Date.now()),
        statusRefreshAt: String(Date.now()),
      },
    });
  }, [params.returnToSpace, router]);

  return (
    <StatusComposerModal
      visible
      asScreen
      initialSpace={initialSpace}
      onClose={handleClose}
      onStatusPosted={handleStatusPosted}
    />
  );
}
