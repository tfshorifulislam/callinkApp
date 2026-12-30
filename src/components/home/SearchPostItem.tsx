import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import { useRouter } from "expo-router";

import { PostCommentsModal } from "@/components/home/PostCommentsModal";
import { RepostModal } from "@/components/home/RepostModal";
import { ShareStatusModal } from "@/components/home/ShareStatusModal";
import { StatusCard } from "@/components/home/StatusCard";
import { StatusMediaViewer } from "@/components/home/StatusMediaViewer";
import { useTheme } from "@/hooks/use-theme";
import {
  emitStatusRepostState,
  subscribeStatusRepostState,
} from "@/services/api/status-repost-events";
import { emitStatusSaveState } from "@/services/api/status-save-events";
import {
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from "@/services/api/statuses.api";
import {
  useQuoteRepostStatusMutation,
  useRepostStatusMutation,
  useSaveStatusMutation,
  useUndoRepostStatusMutation,
  useUnsaveStatusMutation,
} from "@/store/api/baseApi";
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
  const [repostTarget, setRepostTarget] = useState<StatusItem | null>(null);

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

  const [saveStatus] = useSaveStatusMutation();
  const [unsaveStatus] = useUnsaveStatusMutation();
  const [repostStatus] = useRepostStatusMutation();
  const [quoteRepostStatus] = useQuoteRepostStatusMutation();
  const [undoRepostStatus] = useUndoRepostStatusMutation();
  const saveInFlightRef = useRef(false);
  const repostInFlightRef = useRef(false);

  useEffect(() => {
    return subscribeStatusRepostState(({ statusId, repostedByMe, repostCount }) => {
      const targetId = item.id;
      if (targetId !== statusId) return;
      if (item.repostedByMe === repostedByMe && item.repostCount === repostCount) {
        return;
      }
      onUpdateItem({ ...item, repostedByMe, repostCount });
    });
  }, [item, onUpdateItem]);

  const handleToggleSave = useCallback(
    async (post: StatusItem) => {
      if (saveInFlightRef.current) return;
      saveInFlightRef.current = true;
      const wasSaved = Boolean(post.savedByMe);
      const nextSaved = !wasSaved;
      onUpdateItem({ ...post, savedByMe: nextSaved });
      emitStatusSaveState(post.id, nextSaved);
      try {
        if (nextSaved) {
          await saveStatus({ statusId: post.id }).unwrap();
        } else {
          await unsaveStatus({ statusId: post.id }).unwrap();
        }
      } catch (err) {
        onUpdateItem(post);
        emitStatusSaveState(post.id, wasSaved);
        const message =
          err &&
          typeof err === "object" &&
          "data" in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === "string"
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : "Could not update saved status.";
        Alert.alert(
          nextSaved ? "Couldn't save post" : "Couldn't unsave post",
          message,
        );
      } finally {
        saveInFlightRef.current = false;
      }
    },
    [onUpdateItem, saveStatus, unsaveStatus],
  );

  const handleRepost = useCallback(
    async (post: StatusItem) => {
      if (repostInFlightRef.current) return;
      repostInFlightRef.current = true;
      const targetId = post.id;
      const prevReposted = Boolean(post.repostedByMe);
      const prevCount = post.repostCount ?? 0;
      const nextCount = prevReposted ? prevCount : prevCount + 1;
      onUpdateItem({ ...post, repostedByMe: true, repostCount: nextCount });
      emitStatusRepostState(targetId, true, nextCount);
      try {
        const res = await repostStatus({ statusId: targetId }).unwrap();
        onUpdateItem({
          ...post,
          repostedByMe: res.repostedByMe,
          repostCount: res.repostCount,
        });
        emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
      } catch (err) {
        onUpdateItem(post);
        emitStatusRepostState(targetId, prevReposted, prevCount);
        const message =
          err &&
          typeof err === "object" &&
          "data" in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === "string"
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : "Could not repost.";
        Alert.alert("Couldn't repost", message);
      } finally {
        repostInFlightRef.current = false;
      }
    },
    [onUpdateItem, repostStatus],
  );

  const handleQuoteRepost = useCallback(
    async (post: StatusItem, quoteText: string) => {
      if (repostInFlightRef.current) return;
      repostInFlightRef.current = true;
      const targetId = post.id;
      const prevReposted = Boolean(post.repostedByMe);
      const prevCount = post.repostCount ?? 0;
      const nextCount = prevReposted ? prevCount : prevCount + 1;
      onUpdateItem({ ...post, repostedByMe: true, repostCount: nextCount });
      emitStatusRepostState(targetId, true, nextCount);
      try {
        const res = await quoteRepostStatus({
          statusId: targetId,
          quoteText,
        }).unwrap();
        onUpdateItem({
          ...post,
          repostedByMe: res.repostedByMe,
          repostCount: res.repostCount,
        });
        emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
      } catch (err) {
        onUpdateItem(post);
        emitStatusRepostState(targetId, prevReposted, prevCount);
        const message =
          err &&
          typeof err === "object" &&
          "data" in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === "string"
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : "Could not quote repost.";
        Alert.alert("Couldn't quote repost", message);
      } finally {
        repostInFlightRef.current = false;
      }
    },
    [onUpdateItem, quoteRepostStatus],
  );

  const handleUndoRepost = useCallback(
    async (post: StatusItem) => {
      if (repostInFlightRef.current) return;
      repostInFlightRef.current = true;
      const targetId = post.id;
      const prevReposted = Boolean(post.repostedByMe);
      const prevCount = post.repostCount ?? 0;
      const nextCount = prevReposted ? Math.max(0, prevCount - 1) : prevCount;
      onUpdateItem({ ...post, repostedByMe: false, repostCount: nextCount });
      emitStatusRepostState(targetId, false, nextCount);
      try {
        const res = await undoRepostStatus({ statusId: targetId }).unwrap();
        onUpdateItem({
          ...post,
          repostedByMe: res.repostedByMe,
          repostCount: res.repostCount,
        });
        emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
      } catch (err) {
        onUpdateItem(post);
        emitStatusRepostState(targetId, prevReposted, prevCount);
        const message =
          err &&
          typeof err === "object" &&
          "data" in err &&
          err.data &&
          typeof (err.data as { message?: unknown }).message === "string"
            ? (err.data as { message: string }).message
            : err instanceof Error
              ? err.message
              : "Could not undo repost.";
        Alert.alert("Couldn't undo repost", message);
      } finally {
        repostInFlightRef.current = false;
      }
    },
    [onUpdateItem, undoRepostStatus],
  );

  return (
    <>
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
      shouldMountVideo={false}
      videoMuted={muted}
      onAuthorPress={handleAuthorPress}
      onHidePost={noop}
      onOpenMenu={noop}
      onToggleLike={handleToggleLike}
      onShare={onShare}
      onPressRepost={setRepostTarget}
      onToggleSave={handleToggleSave}
      onOpenComments={onOpenComments}
      onToggleMute={() => setMuted((m) => !m)}
      onAudioPlaybackStart={() => setPlayingAudio(true)}
      onOpenMedia={onOpenMedia}
    />
      <RepostModal
        item={repostTarget}
        currentUserId={currentUserId}
        onClose={() => setRepostTarget(null)}
        onRepost={handleRepost}
        onQuoteRepost={handleQuoteRepost}
        onUndoRepost={handleUndoRepost}
      />
    </>
  );
});
