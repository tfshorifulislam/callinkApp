import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import {
  followUser,
  getFollowStatus,
  unfollowUser,
  type FollowButtonState,
} from "@/services/api/follows.api";
import { runDeduped } from "@/services/cache/offline-cache";

export type PostFriendshipStatus =
  | Exclude<FollowButtonState, "self">
  | "error";

export type PostFriendshipEntry = {
  status: PostFriendshipStatus;
  requestId: string | null;
};

type UsePostFriendshipsParams = {
  currentUserId: string;
  authorIds: readonly string[];
  activeAuthorId?: string | null;
  isActive?: boolean;
};

/**
 * Shared author follow state and follow/unfollow mutations for feed & Reels items.
 */
export function usePostFriendships({
  currentUserId,
  authorIds,
  activeAuthorId = null,
  isActive = true,
}: UsePostFriendshipsParams) {
  const [friendshipByUser, setFriendshipByUser] = useState<
    Record<string, PostFriendshipEntry>
  >({});
  const [friendshipActingIds, setFriendshipActingIds] = useState<
    ReadonlySet<string>
  >(new Set());

  const isMountedRef = useRef(true);
  const friendshipByUserRef = useRef<Map<string, PostFriendshipEntry>>(
    new Map(),
  );
  const requestedRef = useRef<Set<string>>(new Set());
  const actingRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const applyEntry = useCallback(
    (authorId: string, entry: PostFriendshipEntry) => {
      friendshipByUserRef.current.set(authorId, entry);
      if (!isMountedRef.current) return;
      setFriendshipByUser((prev) => {
        const existing = prev[authorId];
        return existing?.status === entry.status
          ? prev
          : { ...prev, [authorId]: entry };
      });
    },
    [],
  );

  useEffect(() => {
    if (!currentUserId || !isActive) return;
    const targets = activeAuthorId
      ? [activeAuthorId]
      : authorIds.slice(0, 12);

    for (const authorId of targets) {
      if (
        !authorId ||
        authorId === currentUserId ||
        requestedRef.current.has(authorId)
      ) {
        continue;
      }
      requestedRef.current.add(authorId);
      void runDeduped(`follow:feed:${currentUserId}:${authorId}`, () =>
        getFollowStatus(authorId),
      )
        .then((res) => {
          const status: PostFriendshipStatus =
            res.status === "self" ? "follow" : res.status;
          applyEntry(authorId, { status, requestId: null });
        })
        .catch(() => {
          requestedRef.current.delete(authorId);
        });
    }
  }, [activeAuthorId, applyEntry, authorIds, currentUserId, isActive]);

  const setActing = useCallback((authorId: string, acting: boolean) => {
    if (acting) {
      actingRef.current.add(authorId);
    } else {
      actingRef.current.delete(authorId);
    }
    if (!isMountedRef.current) return;
    setFriendshipActingIds(new Set(actingRef.current));
  }, []);

  const handlePostFriendshipPress = useCallback(
    (authorId: string) => {
      if (!currentUserId || !authorId || authorId === currentUserId) return;
      if (actingRef.current.has(authorId)) return;

      const current = friendshipByUserRef.current.get(authorId);
      const isFollowing = current?.status === "following";

      setActing(authorId, true);
      void (async () => {
        try {
          const res = isFollowing
            ? await unfollowUser(authorId)
            : await followUser(authorId);
          const nextStatus: PostFriendshipStatus =
            res.status === "self" ? "follow" : res.status;
          applyEntry(authorId, { status: nextStatus, requestId: null });
        } catch (err) {
          Alert.alert(
            isFollowing ? "Unfollow" : "Follow",
            err instanceof Error
              ? err.message
              : "Could not update follow status. Please try again.",
          );
        } finally {
          setActing(authorId, false);
        }
      })();
    },
    [applyEntry, currentUserId, setActing],
  );

  const requestUnmutual = useCallback(
    (authorId: string, _authorName?: string | null) => {
      if (!currentUserId || !authorId || authorId === currentUserId) return;
      if (actingRef.current.has(authorId)) return;

      setActing(authorId, true);
      void (async () => {
        try {
          const res = await unfollowUser(authorId);
          const nextStatus: PostFriendshipStatus =
            res.status === "self" ? "follow" : res.status;
          applyEntry(authorId, { status: nextStatus, requestId: null });
        } catch (err) {
          Alert.alert(
            "Unfollow",
            err instanceof Error
              ? err.message
              : "Could not unfollow. Please try again.",
          );
        } finally {
          setActing(authorId, false);
        }
      })();
    },
    [applyEntry, currentUserId, setActing],
  );

  return {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress: handlePostFriendshipPress,
    handlePostFriendshipPress,
    requestUnmutual,
  };
}
