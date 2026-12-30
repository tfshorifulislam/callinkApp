import { useIsFocused } from "@react-navigation/native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { PostCommentsModal } from "@/components/home/PostCommentsModal";
import { RepostModal } from "@/components/home/RepostModal";
import { ShareStatusModal } from "@/components/home/ShareStatusModal";
import { StatusCard } from "@/components/home/StatusCard";
import { StatusMediaViewer } from "@/components/home/StatusMediaViewer";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import type { PostCommentAuthor } from "@/services/api/comments.api";
import {
  emitCommentCountChange,
  getPendingCommentPost,
  setPendingCommentPost,
} from "@/services/api/post-comment-handoff";
import { emitStatusRepostState } from "@/services/api/status-repost-events";
import { emitStatusSaveState } from "@/services/api/status-save-events";
import {
  getStatusById,
  resolveStatusMediaUrl,
  toggleStatusReaction,
} from "@/services/api/statuses.api";
import {
  baseApi,
  useQuoteRepostStatusMutation,
  useRepostStatusMutation,
  useSaveStatusMutation,
  useUndoRepostStatusMutation,
  useUnsaveStatusMutation,
} from "@/store/api/baseApi";
import { useAppDispatch } from "@/store/hooks";
import type { Chat, StatusAuthor, StatusItem } from "@/types/chat";

export default function PostCommentsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const isFocused = useIsFocused();
  const { session } = useAuth();
  const dispatch = useAppDispatch();
  const currentUserId = session?.user.id ?? "";

  const params = useLocalSearchParams<{
    postId?: string;
    postAuthorId?: string;
    focusCommentId?: string;
    initialCommentCount?: string;
  }>();

  const postId = typeof params.postId === "string" ? params.postId : "";
  const postAuthorId =
    typeof params.postAuthorId === "string" ? params.postAuthorId : null;
  const focusCommentId =
    typeof params.focusCommentId === "string" ? params.focusCommentId : null;
  const parsedInitialCount =
    typeof params.initialCommentCount === "string"
      ? Number(params.initialCommentCount)
      : undefined;
  const initialCommentCount =
    typeof parsedInitialCount === "number" && Number.isFinite(parsedInitialCount)
      ? parsedInitialCount
      : undefined;

  const [post, setPost] = useState<StatusItem | null>(() =>
    postId ? getPendingCommentPost(postId) : null,
  );
  const [loadingPost, setLoadingPost] = useState(() => !post && Boolean(postId));
  const [mediaViewerItem, setMediaViewerItem] = useState<StatusItem | null>(
    null,
  );
  const [shareTarget, setShareTarget] = useState<StatusItem | null>(null);
  const [repostTarget, setRepostTarget] = useState<StatusItem | null>(null);
  const [videoMuted, setVideoMuted] = useState(true);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);

  const [saveStatus] = useSaveStatusMutation();
  const [unsaveStatus] = useUnsaveStatusMutation();
  const [repostStatus] = useRepostStatusMutation();
  const [quoteRepostStatus] = useQuoteRepostStatusMutation();
  const [undoRepostStatus] = useUndoRepostStatusMutation();

  const chats = useMemo<Chat[]>(() => [], []);

  useEffect(() => {
    if (!postId) return;
    let cancelled = false;

    void getStatusById(postId)
      .then((fresh) => {
        if (cancelled || !fresh) return;
        setPost(fresh);
        setPendingCommentPost(fresh);
      })
      .catch(() => {
        // Keep cached post if available
      })
      .finally(() => {
        if (!cancelled) setLoadingPost(false);
      });

    return () => {
      cancelled = true;
    };
  }, [postId]);

  const handleAuthorPress = useCallback(
    (author: StatusAuthor | PostCommentAuthor | undefined) => {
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
    async (item: StatusItem) => {
      const nextLiked = !item.reactedByMe;
      const nextCount = Math.max(
        0,
        (item.reactionCount ?? 0) + (nextLiked ? 1 : -1),
      );
      setPost((prev) =>
        prev
          ? { ...prev, reactedByMe: nextLiked, reactionCount: nextCount }
          : prev,
      );
      try {
        const res = await toggleStatusReaction(item.id);
        setPost((prev) =>
          prev
            ? {
                ...prev,
                reactedByMe: res.reactedByMe,
                reactionCount: res.reactionCount,
              }
            : prev,
        );
      } catch {
        setPost((prev) =>
          prev
            ? {
                ...prev,
                reactedByMe: item.reactedByMe,
                reactionCount: item.reactionCount,
              }
            : prev,
        );
      }
    },
    [],
  );

  const handleToggleSave = useCallback(
    async (item: StatusItem) => {
      const nextSaved = !item.savedByMe;
      setPost((prev) => (prev ? { ...prev, savedByMe: nextSaved } : prev));
      emitStatusSaveState(item.id, nextSaved);
      try {
        if (nextSaved) {
          await saveStatus({ statusId: item.id }).unwrap();
        } else {
          await unsaveStatus({ statusId: item.id }).unwrap();
        }
      } catch {
        setPost((prev) =>
          prev ? { ...prev, savedByMe: item.savedByMe } : prev,
        );
        emitStatusSaveState(item.id, Boolean(item.savedByMe));
      }
    },
    [saveStatus, unsaveStatus],
  );

  const handleRepost = useCallback(
    async (item: StatusItem) => {
      const targetId = item.id;
      const res = await repostStatus({ statusId: targetId }).unwrap();
      setPost((prev) =>
        prev
          ? {
              ...prev,
              repostedByMe: res.repostedByMe,
              repostCount: res.repostCount,
            }
          : prev,
      );
      emitStatusRepostState(targetId, res.repostedByMe, res.repostCount);
    },
    [repostStatus],
  );

  const handleQuoteRepost = useCallback(
    async (item: StatusItem, quoteText: string) => {
      const res = await quoteRepostStatus({
        statusId: item.id,
        quoteText,
      }).unwrap();
      emitStatusRepostState(item.id, res.repostedByMe, res.repostCount);
      setPost((prev) =>
        prev
          ? {
              ...prev,
              repostedByMe: res.repostedByMe,
              repostCount: res.repostCount,
            }
          : prev,
      );
    },
    [quoteRepostStatus],
  );

  const handleUndoRepost = useCallback(
    async (item: StatusItem) => {
      const res = await undoRepostStatus({ statusId: item.id }).unwrap();
      setPost((prev) =>
        prev
          ? {
              ...prev,
              repostedByMe: res.repostedByMe,
              repostCount: res.repostCount,
            }
          : prev,
      );
      emitStatusRepostState(item.id, res.repostedByMe, res.repostCount);
    },
    [undoRepostStatus],
  );

  const handleCommentCountChange = useCallback(
    (id: string, commentCount: number) => {
      setPost((prev) => (prev ? { ...prev, commentCount } : prev));
      emitCommentCountChange(id, commentCount);
      dispatch(baseApi.util.invalidateTags(["StatusFeed", "Status"]));
    },
    [dispatch],
  );

  const headerPost = useMemo(() => {
    if (loadingPost && !post) {
      return (
        <View style={styles.postLoader}>
          <ActivityIndicator size="small" color={theme.primary} />
        </View>
      );
    }
    if (!post) return null;

    return (
      <View style={[styles.postWrap, { borderBottomColor: theme.border }]}>
        <StatusCard
          item={post}
          theme={theme}
          isMine={post.userId === currentUserId}
          remoteVideoUrl={
            resolveStatusMediaUrl(post.videoUrl) ?? post.videoUrl ?? undefined
          }
          remoteImageUrl={
            resolveStatusMediaUrl(post.imageUrl) ?? post.imageUrl ?? undefined
          }
          remoteAudioUrl={
            resolveStatusMediaUrl(post.audioUrl) ?? post.audioUrl ?? undefined
          }
          isActiveVideo={isFocused && mediaViewerItem === null && post.type === "video"}
          isActiveAudio={isFocused && isAudioPlaying && post.type === "audio"}
          shouldMountVideo={isFocused && post.type === "video"}
          isFeedActive={isFocused}
          mediaUnavailableOffline={false}
          videoMuted={videoMuted}
          onAuthorPress={handleAuthorPress}
          onHidePost={() => {}}
          onOpenMenu={() => {}}
          onToggleLike={handleToggleLike}
          onShare={setShareTarget}
          onPressRepost={setRepostTarget}
          onToggleSave={handleToggleSave}
          onOpenComments={() => {}}
          onToggleMute={() => setVideoMuted((m) => !m)}
          onAudioPlaybackStart={() => setIsAudioPlaying(true)}
          onOpenMedia={setMediaViewerItem}
          onPollUpdated={(_statusId, updatedPoll) =>
            setPost((prev) => (prev ? { ...prev, poll: updatedPoll } : prev))
          }
        />
      </View>
    );
  }, [
    currentUserId,
    handleAuthorPress,
    handleToggleLike,
    handleToggleSave,
    isAudioPlaying,
    isFocused,
    loadingPost,
    mediaViewerItem,
    post,
    theme,
    videoMuted,
  ]);

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <PostCommentsModal
        asScreen
        visible={Boolean(postId)}
        postId={postId || null}
        postAuthorId={post?.userId ?? postAuthorId}
        focusCommentId={focusCommentId}
        initialCommentCount={post?.commentCount ?? initialCommentCount}
        listHeaderComponent={headerPost}
        onClose={() => router.back()}
        onCommentCountChange={handleCommentCountChange}
        onAuthorPress={handleAuthorPress}
      />

      <StatusMediaViewer
        visible={mediaViewerItem !== null}
        item={mediaViewerItem as StatusItem}
        onClose={() => setMediaViewerItem(null)}
      />

      <ShareStatusModal
        visible={Boolean(shareTarget)}
        status={shareTarget}
        chats={chats}
        onClose={() => setShareTarget(null)}
      />

      <RepostModal
        item={repostTarget}
        currentUserId={currentUserId}
        onClose={() => setRepostTarget(null)}
        onRepost={handleRepost}
        onQuoteRepost={handleQuoteRepost}
        onUndoRepost={handleUndoRepost}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  postLoader: {
    paddingVertical: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  postWrap: {
    marginBottom: 8,
    paddingBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
