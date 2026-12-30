import { memo, useMemo, type ReactElement } from "react";
import {
  StyleSheet,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { StatusPanel } from "@/components/home/StatusPanel";
import { EmptyState } from "@/components/shared/EmptyState";
import type { Chat, StatusAuthor, StatusItem } from "@/types/chat";

export interface ProfilePostsProps {
  currentUserId: string;
  viewedUserId: string;
  chats: Chat[];
  isOffline: boolean;
  isPaneActive?: boolean;
  refreshKey?: number;
  headerElement?: ReactElement;
  onOpenAuthorProfile?: (author: StatusAuthor | undefined) => void;
  onOpenMedia: (item: StatusItem) => void;
  onPostCountResolved?: (total: number) => void;
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

/**
 * Profile feed list displaying only the viewed user's posts via StatusPanel's
 * author-filter mode, with the ProfileInfo header scrolling above the posts.
 */
export const ProfilePosts = memo(function ProfilePosts({
  currentUserId,
  viewedUserId,
  chats,
  isOffline,
  isPaneActive = true,
  refreshKey,
  headerElement,
  onOpenAuthorProfile,
  onOpenMedia,
  onPostCountResolved,
  onScroll,
}: ProfilePostsProps) {
  const authorFilterUserIds = useMemo(() => [viewedUserId], [viewedUserId]);

  if (!viewedUserId) {
    return (
      <>
        {headerElement}
        <EmptyState title="Not signed in." titleStyle={styles.emptyTitle} />
      </>
    );
  }

  return (
    <StatusPanel
      currentUserId={currentUserId}
      chats={chats}
      isOffline={isOffline}
      isPaneActive={isPaneActive}
      refreshKey={refreshKey}
      onOpenAuthorProfile={onOpenAuthorProfile}
      authorFilterUserIds={authorFilterUserIds}
      hideFeedHeader
      onOpenMedia={onOpenMedia}
      listHeaderComponent={headerElement}
      onAuthorTotalCount={onPostCountResolved}
      onScroll={onScroll}
    />
  );
});

const styles = StyleSheet.create({
  emptyTitle: {
    fontSize: 14,
    fontWeight: "400",
  },
});
