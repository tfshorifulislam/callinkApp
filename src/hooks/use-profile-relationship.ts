import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import { useTheme } from "@/hooks/use-theme";
import { createConversation } from "@/services/api/conversations.api";
import {
  followUser,
  getFollowStatus,
  unfollowUser,
  type FollowButtonState,
  type FollowRelationshipStatus,
} from "@/services/api/follows.api";
import { runDeduped } from "@/services/cache/offline-cache";

export type ProfileRelationshipKind =
  | "loading"
  | "follow"
  | "following"
  | "follow_back";

function notifyRelationshipError(
  title: string,
  err: unknown,
  fallback: string,
) {
  const message =
    err instanceof Error &&
    err.message &&
    !/Request failed \(\d+\)/.test(err.message)
      ? err.message
      : fallback;
  Alert.alert(title, message);
}

/**
 * Manages one-way Follow relationship state and direct-message launcher
 * for another user's Profile pane.
 */
export function useProfileRelationship({
  currentUserId,
  viewedUserId,
  isOwnProfile,
}: {
  currentUserId: string;
  viewedUserId: string;
  viewedUserName?: string;
  isOwnProfile: boolean;
}) {
  const theme = useTheme();
  const router = useRouter();
  const relKey = `${currentUserId}:${viewedUserId}`;
  const [relState, setRelState] = useState<{
    key: string;
    entry: FollowRelationshipStatus | null;
  }>({ key: "", entry: null });
  const [relActing, setRelActing] = useState(false);
  const relActingRef = useRef(false);
  const relEntry = relState.key === relKey ? relState.entry : null;

  useEffect(() => {
    if (isOwnProfile || !viewedUserId || !currentUserId) return;
    let cancelled = false;
    void runDeduped(`follow:profile:${relKey}`, () =>
      getFollowStatus(viewedUserId),
    )
      .then((entry) => {
        if (!cancelled) {
          setRelState({ key: relKey, entry });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRelState({
            key: relKey,
            entry: {
              userId: currentUserId,
              targetUserId: viewedUserId,
              isFollowing: false,
              followsMe: false,
              status: "follow",
              followersCount: 0,
              followingCount: 0,
            },
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isOwnProfile, viewedUserId, currentUserId, relKey]);

  const handleRelationshipPress = useCallback(() => {
    const entry = relEntry;
    if (!entry || relActingRef.current) return;

    relActingRef.current = true;
    setRelActing(true);
    void (async () => {
      try {
        if (entry.isFollowing) {
          const updated = await unfollowUser(viewedUserId);
          setRelState({ key: relKey, entry: updated });
        } else {
          const updated = await followUser(viewedUserId);
          setRelState({ key: relKey, entry: updated });
        }
      } catch (err) {
        notifyRelationshipError(
          entry.isFollowing ? "Unfollow" : "Follow",
          err,
          "Could not update follow status. Please try again.",
        );
      } finally {
        relActingRef.current = false;
        setRelActing(false);
      }
    })();
  }, [relEntry, relKey, viewedUserId]);

  const resolvedStatus: FollowButtonState | "loading" =
    relEntry === null
      ? "loading"
      : relEntry.isFollowing
        ? "following"
        : relEntry.followsMe
          ? "follow_back"
          : "follow";

  const relKind: ProfileRelationshipKind =
    resolvedStatus === "loading" ? "loading" : resolvedStatus;

  const relLabel =
    relKind === "following"
      ? "Following"
      : relKind === "follow_back"
        ? "Follow Back"
        : "Follow";

  const relIsPrimary = relKind === "follow" || relKind === "follow_back";
  const relIconName =
    relKind === "following"
      ? ({
          ios: "person.crop.circle.badge.checkmark",
          android: "how_to_reg",
          web: "how_to_reg",
        } as const)
      : ({
          ios: "person.crop.circle.badge.plus",
          android: "person_add",
          web: "person_add",
        } as const);

  const relForeground = relIsPrimary
    ? theme.primaryForeground
    : theme.text;
  const relDisabled = relKind === "loading" || relActing;

  const openingChatRef = useRef(false);
  const [openingChat, setOpeningChat] = useState(false);

  const handleMessagePress = useCallback(() => {
    if (openingChatRef.current || !viewedUserId) return;
    openingChatRef.current = true;
    setOpeningChat(true);
    void (async () => {
      try {
        const { conversation } = await createConversation({
          participantId: viewedUserId,
        });
        router.push(`/(app)/chat/${conversation.id}` as never);
      } catch (err) {
        Alert.alert(
          "Message",
          err instanceof Error
            ? err.message
            : "Could not open chat. Please try again.",
        );
      } finally {
        openingChatRef.current = false;
        setOpeningChat(false);
      }
    })();
  }, [router, viewedUserId]);

  return {
    relKind,
    relLabel,
    relIsPrimary,
    relIconName,
    relForeground,
    relDisabled,
    relActing,
    followersCount: relEntry?.followersCount ?? null,
    followingCount: relEntry?.followingCount ?? null,
    handleRelationshipPress,
    openingChat,
    handleMessagePress,
  };
}
