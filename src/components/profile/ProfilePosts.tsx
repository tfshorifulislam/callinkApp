import { memo, type ReactElement } from "react";
import { StyleSheet } from "react-native";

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
  headerElement: ReactElement;
  onOpenAuthorProfile?: (author: StatusAuthor | undefined) => void;
  onOpenMedia: (item: StatusItem) => void;
  onPostCountResolved?: (total: number) => void;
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
}: ProfilePostsProps) {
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
      authorFilterUserIds={[viewedUserId]}
      hideFeedHeader
      onOpenMedia={onOpenMedia}
      listHeaderComponent={headerElement}
      onAuthorTotalCount={onPostCountResolved}
    />
  );
});

const styles = StyleSheet.create({
  emptyTitle: {
    fontSize: 14,
    fontWeight: "400",
  },
});
