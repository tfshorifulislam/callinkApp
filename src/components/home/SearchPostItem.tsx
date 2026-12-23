import { memo, useCallback, useState } from "react";
import { useRouter } from "expo-router";

import { PostCommentsModal } from "@/components/home/PostCommentsModal";
import { ShareStatusModal } from "@/components/home/ShareStatusModal";
import { StatusCard } from "@/components/home/StatusCard";
import { StatusMediaViewer } from "@/components/home/StatusMediaViewer";
import { useTheme } from "@/hooks/use-theme";
import {
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from "@/services/api/statuses.api";
import type { Chat, StatusAuthor, StatusItem } from "@/types/chat";

type SearchPostListModalsProps = {
  mediaViewerItem: StatusItem | null;
  onCloseMediaViewer: () => void;
  commentsTarget: StatusItem | null;
  onCloseComments: () => void;
  onCommentCountChange: (postId: string, commentCount: number) => void;
  shareTarget: StatusItem | null;
  onCloseShare: () => void;
  chats?: Chat[];
};

export function SearchPostListModals({
  mediaViewerItem,
  onCloseMediaViewer,
  commentsTarget,
  onCloseComments,
  onCommentCountChange,
  shareTarget,
  onCloseShare,
  chats = [],
}: SearchPostListModalsProps) {
  const router = useRouter();

  const handleAuthorPress = useCallback(
    (author: { id: string; name?: string; username?: string; avatarUrl?: string | null }) => {
      if (!author?.id) return;
      onCloseComments();
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: author.id,
          viewUsername: author.username ?? "",
          viewName: author.name ?? "",
          viewAvatarUrl: author.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [onCloseComments, router],
  );

  return (
    <>
      <StatusMediaViewer
        visible={mediaViewerItem !== null}
        item={mediaViewerItem as StatusItem}
        onClose={onCloseMediaViewer}
      />
      <PostCommentsModal
        visible={Boolean(commentsTarget)}
        postId={commentsTarget?.id ?? null}
        postAuthorId={commentsTarget?.userId ?? null}
        initialCommentCount={commentsTarget?.commentCount}
        onClose={onCloseComments}
        onCommentCountChange={onCommentCountChange}
        onAuthorPress={handleAuthorPress}
      />
      <ShareStatusModal
        visible={Boolean(shareTarget)}
        status={shareTarget}
        chats={chats}
        onClose={onCloseShare}
      />
    </>
  );
}

type SearchPostItemProps = {
  item: StatusItem;
  currentUserId: string;
  onUpdateItem: (updated: StatusItem) => void;
  onOpenComments: (item: StatusItem) => void;
  onOpenMedia: (item: StatusItem) => void;
  onShare: (item: StatusItem) => void;
};

const noop = () => undefined;

export const SearchPostItem = memo(function SearchPostItem({
  item,
  currentUserId,
  onUpdateItem,
  onOpenComments,
  onOpenMedia,
  onShare,
}: SearchPostItemProps) {
  const theme = useTheme();
  const router = useRouter();
  const [muted, setMuted] = useState(true);
  const [playingAudio, setPlayingAudio] = useState(false);

  const handleAuthorPress = useCallback(
    (author: StatusAuthor | undefined) => {
      if (!author?.id) return;
      router.navigate({
        pathname: "/",
        params: {
          homeTab: "profile",
          viewUserId: author.id,
          viewUsername: author.username ?? "",
          viewName: author.name ?? "",
          viewAvatarUrl: author.avatarUrl ?? "",
          viewUserAt: String(Date.now()),
        },
      } as never);
    },
    [router],
  );

  const handleToggleLike = useCallback(
    (post: StatusItem) => {
      const nextReacted = !post.reactedByMe;
      const nextCount = Math.max(
        0,
        (post.reactionCount ?? 0) + (nextReacted ? 1 : -1),
      );
      onUpdateItem({
        ...post,
        reactedByMe: nextReacted,
        reactionCount: nextCount,
      });
      void toggleStatusReaction(post.id, nextReacted)
        .then((res) => {
          onUpdateItem({
            ...post,
            reactedByMe: res.reactedByMe,
            reactionCount: res.reactionCount,
          });
        })
        .catch(() => {
          onUpdateItem(post);
        });
    },
    [onUpdateItem],
  );

  return (
    <StatusCard
      item={item}
      theme={theme}
      isMine={item.userId === currentUserId}
      remoteImageUrl={resolveStatusMediaUrl(item.imageUrl) ?? undefined}
      remoteVideoUrl={resolveStatusMediaUrl(item.videoUrl) ?? undefined}
      remoteAudioUrl={resolveStatusMediaUrl(item.audioUrl) ?? undefined}
      mediaUnavailableOffline={false}
      isActiveVideo={false}
      isActiveAudio={playingAudio}
      shouldMountVideo={item.type === "video"}
      videoMuted={muted}
      onAuthorPress={handleAuthorPress}
      onHidePost={noop}
      onOpenMenu={noop}
      onToggleLike={handleToggleLike}
      onShare={onShare}
      onOpenComments={onOpenComments}
      onToggleMute={() => setMuted((m) => !m)}
      onAudioPlaybackStart={() => setPlayingAudio(true)}
      onOpenMedia={onOpenMedia}
    />
  );
});
