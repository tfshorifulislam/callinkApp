import type { StatusItem } from "@/types/chat";

const MAX_HANDOFF_POSTS = 20;
const pendingPosts = new Map<string, StatusItem>();
const commentCountListeners = new Set<
  (postId: string, commentCount: number) => void
>();

export function setPendingCommentPost(post: StatusItem): void {
  if (!post?.id) return;
  if (pendingPosts.size >= MAX_HANDOFF_POSTS && !pendingPosts.has(post.id)) {
    const oldest = pendingPosts.keys().next().value;
    if (oldest) pendingPosts.delete(oldest);
  }
  pendingPosts.set(post.id, post);
}

export function getPendingCommentPost(postId: string): StatusItem | null {
  return pendingPosts.get(postId) ?? null;
}

export function emitCommentCountChange(
  postId: string,
  commentCount: number,
): void {
  for (const listener of commentCountListeners) {
    try {
      listener(postId, commentCount);
    } catch {
      // Ignore listener errors
    }
  }
}

export function subscribeCommentCountChange(
  listener: (postId: string, commentCount: number) => void,
): () => void {
  commentCountListeners.add(listener);
  return () => {
    commentCountListeners.delete(listener);
  };
}
