import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import { useColorScheme } from "@/hooks/use-color-scheme";
import { useTheme } from "@/hooks/use-theme";
import { ApiError } from "@/services/api/client";
import { createConversation } from "@/services/api/conversations.api";
import {
  getFriendshipRateLimitMessage,
  MUTUAL_WEEKLY_APPROACHING_MESSAGE,
  recordMutualSendSuccessForUser,
  seedMutualUsageFromResponse,
} from "@/services/api/friendship-rate-limit";
import {
  acceptMutualRequest,
  cancelMutualRequest,
  getFriendshipStatus,
  sendMutualRequest,
  unmutualUser,
  type FriendshipStatus,
} from "@/services/api/friendships.api";
import {
  getFriendshipPairVersion,
  runDeduped,
  subscribeFriendshipUpdates,
  upsertCachedFriendshipStatus,
} from "@/services/cache/offline-cache";

export type ProfileRelationshipKind =
  | "loading"
  | "mutual"
  | "cancel"
  | "unmutual"
  | "accept";

function notifyRelationshipError(
  title: string,
  err: unknown,
  fallback: string,
  rateLimitAware = false,
) {
  let message = fallback;
  const status = err instanceof ApiError ? err.status : undefined;
  if (status === 429 && rateLimitAware) {
    message = getFriendshipRateLimitMessage(err) ?? fallback;
  } else if (status === 429) {
    message = fallback;
  } else if (
    err instanceof Error &&
    err.message &&
    !/Request failed \(\d+\)/.test(err.message)
  ) {
    message = err.message;
  }
  Alert.alert(title, message);
}

/**
 * Manages Mutual/Unmutual friendship relationship state and direct-message
 * launcher for another user's Profile pane, synced with the shared cache.
 */
export function useProfileRelationship({
  currentUserId,
  viewedUserId,
  viewedUserName,
  isOwnProfile,
}: {
  currentUserId: string;
  viewedUserId: string;
  viewedUserName: string;
  isOwnProfile: boolean;
}) {
  const theme = useTheme();
  const router = useRouter();
  const relKey = `${currentUserId}:${viewedUserId}`;
  const [relState, setRelState] = useState<{
    key: string;
    entry: FriendshipStatus | null;
  }>({ key: "", entry: null });
  const [relActing, setRelActing] = useState(false);
  const relActingRef = useRef(false);
  const relEntry = relState.key === relKey ? relState.entry : null;

  useEffect(() => {
    if (isOwnProfile || !viewedUserId || !currentUserId) return;
    let cancelled = false;
    const versionAtStart = getFriendshipPairVersion(
      currentUserId,
      viewedUserId,
    );
    void runDeduped(`friendship:profile:${relKey}`, () =>
      getFriendshipStatus(viewedUserId),
    )
      .then((entry) => {
        if (
          cancelled ||
          getFriendshipPairVersion(currentUserId, viewedUserId) !==
            versionAtStart
        ) {
          return;
        }
        setRelState({ key: relKey, entry });
        seedMutualUsageFromResponse(currentUserId, entry.rateLimit);
        upsertCachedFriendshipStatus(
          currentUserId,
          viewedUserId,
          { status: entry.status, requestId: entry.requestId },
          { authoritative: false },
        );
      })
      .catch(() => {
        if (
          cancelled ||
          getFriendshipPairVersion(currentUserId, viewedUserId) !==
            versionAtStart
        ) {
          return;
        }
        setRelState({
          key: relKey,
          entry: {
            status: "none",
            isMutual: false,
            requestId: null,
          },
        });
      });
    const unsubscribe = subscribeFriendshipUpdates(
      currentUserId,
      (targetUserId, entry) => {
        if (targetUserId !== viewedUserId || relActingRef.current) return;
        const normalizedStatus =
          entry.status === "mutual" ||
          entry.status === "pending_outgoing" ||
          entry.status === "pending_incoming"
            ? entry.status
            : "none";
        setRelState({
          key: relKey,
          entry: {
            status: normalizedStatus,
            isMutual: normalizedStatus === "mutual",
            requestId: entry.requestId,
          },
        });
      },
    );
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isOwnProfile, viewedUserId, currentUserId, relKey]);

  const applyRelationship = useCallback(
    (entry: FriendshipStatus) => {
      setRelState({ key: relKey, entry });
      upsertCachedFriendshipStatus(
        currentUserId,
        viewedUserId,
        { status: entry.status, requestId: entry.requestId },
        { authoritative: true },
      );
    },
    [currentUserId, relKey, viewedUserId],
  );

  const handleRelationshipPress = useCallback(() => {
    const entry = relEntry;
    if (!entry || relActingRef.current) return;
    const prior = entry;

    const beginActing = () => {
      relActingRef.current = true;
      setRelActing(true);
    };
    const clearActing = () => {
      relActingRef.current = false;
      setRelActing(false);
    };

    if (prior.status === "mutual") {
      Alert.alert(
        "Unmutual",
        `Remove ${viewedUserName} from your Mutual connections?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Unmutual",
            style: "destructive",
            onPress: () => {
              if (relActingRef.current) return;
              beginActing();
              void (async () => {
                try {
                  await unmutualUser(viewedUserId);
                  applyRelationship({
                    status: "none",
                    isMutual: false,
                    requestId: null,
                  });
                } catch (err) {
                  applyRelationship(prior);
                  notifyRelationshipError(
                    "Unmutual",
                    err,
                    "Could not unmutual. Please try again.",
                  );
                } finally {
                  clearActing();
                }
              })();
            },
          },
        ],
      );
      return;
    }

    beginActing();
    void (async () => {
      try {
        if (prior.status === "pending_outgoing") {
          let requestId = prior.requestId;
          if (!requestId) {
            try {
              const fresh = await getFriendshipStatus(viewedUserId);
              if (fresh.status !== "pending_outgoing") {
                applyRelationship(fresh);
                return;
              }
              requestId = fresh.requestId;
            } catch (err) {
              notifyRelationshipError(
                "Cancel Request",
                err,
                "Could not cancel request. Please try again.",
              );
              return;
            }
            if (!requestId) {
              notifyRelationshipError(
                "Cancel Request",
                null,
                "Could not cancel request. Please try again.",
              );
              return;
            }
          }
          try {
            await cancelMutualRequest(requestId);
            applyRelationship({
              status: "none",
              isMutual: false,
              requestId: null,
            });
          } catch (err) {
            applyRelationship(prior);
            notifyRelationshipError(
              "Cancel Request",
              err,
              "Could not cancel request. Please try again.",
            );
          }
          return;
        }

        if (prior.status === "pending_incoming") {
          let requestId = prior.requestId;
          if (!requestId) {
            try {
              const fresh = await getFriendshipStatus(viewedUserId);
              if (fresh.status !== "pending_incoming") {
                applyRelationship(fresh);
                return;
              }
              requestId = fresh.requestId;
            } catch (err) {
              notifyRelationshipError(
                "Mutual",
                err,
                "Could not accept mutual request. Please try again.",
              );
              return;
            }
            if (!requestId) {
              notifyRelationshipError(
                "Mutual",
                null,
                "Could not accept mutual request. Please try again.",
              );
              return;
            }
          }
          try {
            await acceptMutualRequest(requestId);
            applyRelationship({
              status: "mutual",
              isMutual: true,
              requestId: null,
            });
          } catch (err) {
            applyRelationship(prior);
            notifyRelationshipError(
              "Mutual",
              err,
              "Could not accept mutual request. Please try again.",
            );
          }
          return;
        }

        try {
          const result = await sendMutualRequest(viewedUserId);
          applyRelationship(result);
          if (recordMutualSendSuccessForUser(currentUserId, result.rateLimit)) {
            Alert.alert("Mutual", MUTUAL_WEEKLY_APPROACHING_MESSAGE);
          }
        } catch (err) {
          applyRelationship(prior);
          notifyRelationshipError(
            "Mutual",
            err,
            "Could not send mutual request. Please try again.",
            true,
          );
        }
      } finally {
        clearActing();
      }
    })();
  }, [
    applyRelationship,
    currentUserId,
    relEntry,
    viewedUserId,
    viewedUserName,
  ]);

  const relKind: ProfileRelationshipKind =
    relEntry === null
      ? "loading"
      : relEntry.status === "mutual"
        ? "unmutual"
        : relEntry.status === "pending_outgoing"
          ? "cancel"
          : relEntry.status === "pending_incoming"
            ? "accept"
            : "mutual";

  const relLabel =
    relKind === "cancel"
      ? "Requested"
      : relKind === "unmutual"
        ? "Unmutual"
        : relKind === "accept"
          ? "Accept"
          : "Mutual";
  const relIsPrimary = relKind === "mutual" || relKind === "accept";
  const relIconName =
    relKind === "cancel"
      ? ({
          ios: "person.crop.circle.badge.xmark",
          android: "person_remove",
          web: "person_remove",
        } as const)
      : relKind === "unmutual"
        ? ({
            ios: "person.crop.circle.badge.minus",
            android: "person_off",
            web: "person_off",
          } as const)
        : relKind === "accept"
          ? ({ ios: "checkmark", android: "check", web: "check" } as const)
          : ({
              ios: "person.crop.circle.badge.plus",
              android: "person_add",
              web: "person_add",
            } as const);
  const colorScheme = useColorScheme();
  const primaryForegroundColor = colorScheme === "dark" ? "#000000" : "#FFFFFF";
  const relForeground = relIsPrimary
    ? primaryForegroundColor
    : relKind === "unmutual"
      ? theme.textSecondary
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
    handleRelationshipPress,
    openingChat,
    handleMessagePress,
  };
}
