import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import { ApiError } from "@/services/api/client";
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
  type FriendshipStatusKind,
} from "@/services/api/friendships.api";
import {
  getFriendshipPairVersion,
  getMemoryCachedFriendshipStatuses,
  loadCachedFriendshipStatuses,
  runDeduped,
  subscribeFriendshipUpdates,
  upsertCachedFriendshipStatus,
  type CachedFriendshipStatuses,
} from "@/services/cache/offline-cache";

export type PostFriendshipStatus = FriendshipStatusKind | "error";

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
 * Shared author friendship state, cross-screen cache synchronization,
 * shared weekly usage warnings, and server-confirmed request mutations
 * (send, cancel, accept, unmutual) for feed items.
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
  const friendshipRequestedRef = useRef<Set<string>>(new Set());
  const friendshipActingRef = useRef<Set<string>>(new Set());
  const friendshipSeqRef = useRef<Map<string, number>>(new Map());
  const pendingEntriesRef = useRef<Record<string, PostFriendshipEntry>>({});
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevIsActiveRef = useRef(isActive);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
    };
  }, []);

  const applyEntry = useCallback(
    (authorId: string, entry: PostFriendshipEntry) => {
      friendshipByUserRef.current.set(authorId, entry);
      if (!isMountedRef.current) return;
      setFriendshipByUser((prev) => {
        const existing = prev[authorId];
        return existing?.status === entry.status &&
          existing?.requestId === entry.requestId
          ? prev
          : { ...prev, [authorId]: entry };
      });
    },
    [],
  );

  const queueBackgroundEntry = useCallback(
    (authorId: string, entry: PostFriendshipEntry) => {
      friendshipByUserRef.current.set(authorId, entry);
      pendingEntriesRef.current[authorId] = entry;
      if (flushTimerRef.current) return;
      flushTimerRef.current = setTimeout(() => {
        flushTimerRef.current = null;
        if (!isMountedRef.current) return;
        const batch = pendingEntriesRef.current;
        pendingEntriesRef.current = {};
        const entries = Object.entries(batch);
        if (entries.length === 0) return;
        setFriendshipByUser((prev) => {
          let next: Record<string, PostFriendshipEntry> | null = null;
          for (const [id, value] of entries) {
            const existing = prev[id];
            if (
              existing?.status !== value.status ||
              existing?.requestId !== value.requestId
            ) {
              if (!next) next = { ...prev };
              next[id] = value;
            }
          }
          return next ?? prev;
        });
      }, 60);
    },
    [],
  );

  const bumpSeq = useCallback((authorId: string) => {
    const next = (friendshipSeqRef.current.get(authorId) ?? 0) + 1;
    friendshipSeqRef.current.set(authorId, next);
    return next;
  }, []);

  const clearActing = useCallback((authorId: string) => {
    friendshipActingRef.current.delete(authorId);
    if (!isMountedRef.current) return;
    setFriendshipActingIds((prev) => {
      if (!prev.has(authorId)) return prev;
      const next = new Set(prev);
      next.delete(authorId);
      return next;
    });
  }, []);

  const notifyError = useCallback(
    (
      title: string,
      err: unknown,
      fallback: string,
      rateLimitAware = false,
    ) => {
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
    },
    [],
  );

  const syncFromMemoryCache = useCallback(() => {
    if (!currentUserId) return;
    const memoryRecord = getMemoryCachedFriendshipStatuses(currentUserId);
    if (!memoryRecord) return;
    for (const [authorId, entry] of Object.entries(memoryRecord)) {
      if (!authorId || authorId === currentUserId) continue;
      if (friendshipActingRef.current.has(authorId)) continue;
      if (!entry || typeof entry.status !== "string") continue;
      const nextEntry: PostFriendshipEntry = {
        status: entry.status as PostFriendshipStatus,
        requestId:
          typeof entry.requestId === "string" ? entry.requestId : null,
      };
      const current = friendshipByUserRef.current.get(authorId);
      if (
        current?.status !== nextEntry.status ||
        current?.requestId !== nextEntry.requestId
      ) {
        bumpSeq(authorId);
        queueBackgroundEntry(authorId, nextEntry);
      }
    }
  }, [bumpSeq, currentUserId, queueBackgroundEntry]);

  // Seed from shared RAM + disk friendship cache without overwriting newer
  // server-confirmed entries.
  useEffect(() => {
    let active = true;
    const seed = (record: CachedFriendshipStatuses | null) => {
      if (!record) return;
      for (const [authorId, entry] of Object.entries(record)) {
        if (!authorId || authorId === currentUserId) continue;
        if (friendshipByUserRef.current.has(authorId)) continue;
        if (getFriendshipPairVersion(currentUserId, authorId) > 0) continue;
        if (!entry || typeof entry.status !== "string") continue;
        queueBackgroundEntry(authorId, {
          status: entry.status as PostFriendshipStatus,
          requestId:
            typeof entry.requestId === "string" ? entry.requestId : null,
        });
      }
    };
    seed(getMemoryCachedFriendshipStatuses(currentUserId));
    void loadCachedFriendshipStatuses(currentUserId).then((record) => {
      if (active) seed(record);
    });
    return () => {
      active = false;
    };
  }, [currentUserId, queueBackgroundEntry]);

  // Subscribe to real-time cross-screen updates (ProfilePanel, Mutual screen,
  // StatusPanel).
  useEffect(() => {
    return subscribeFriendshipUpdates(currentUserId, (targetUserId, entry) => {
      if (!targetUserId || targetUserId === currentUserId) return;
      if (friendshipActingRef.current.has(targetUserId)) return;
      bumpSeq(targetUserId);
      applyEntry(targetUserId, {
        status: entry.status as PostFriendshipStatus,
        requestId: entry.requestId,
      });
    });
  }, [applyEntry, bumpSeq, currentUserId]);

  // Sync from RAM cache whenever this pane becomes active (false -> true).
  useEffect(() => {
    const wasActive = prevIsActiveRef.current;
    prevIsActiveRef.current = isActive;
    if (!wasActive && isActive) {
      syncFromMemoryCache();
    }
  }, [isActive, syncFromMemoryCache]);

  // Fetch friendship status once per unique author in the feed.
  useEffect(() => {
    if (!currentUserId || authorIds.length === 0) return;
    for (const authorId of authorIds) {
      if (!authorId || authorId === currentUserId) continue;
      if (friendshipRequestedRef.current.has(authorId)) continue;
      friendshipRequestedRef.current.add(authorId);
      const seqAtStart = friendshipSeqRef.current.get(authorId) ?? 0;
      const versionAtStart = getFriendshipPairVersion(currentUserId, authorId);
      void runDeduped(`friendship:status:${authorId}`, () =>
        getFriendshipStatus(authorId),
      )
        .then((result) => {
          if (
            (friendshipSeqRef.current.get(authorId) ?? 0) !== seqAtStart ||
            getFriendshipPairVersion(currentUserId, authorId) !== versionAtStart
          ) {
            return;
          }
          const nextEntry: PostFriendshipEntry = {
            status: result.status,
            requestId: result.requestId,
          };
          queueBackgroundEntry(authorId, nextEntry);
          upsertCachedFriendshipStatus(currentUserId, authorId, nextEntry, {
            authoritative: false,
          });
          seedMutualUsageFromResponse(currentUserId, result.rateLimit);
        })
        .catch(() => {
          if (
            (friendshipSeqRef.current.get(authorId) ?? 0) !== seqAtStart ||
            getFriendshipPairVersion(currentUserId, authorId) !== versionAtStart
          ) {
            return;
          }
          friendshipRequestedRef.current.delete(authorId);
          queueBackgroundEntry(authorId, {
            status: "error",
            requestId: null,
          });
        });
    }
  }, [authorIds, currentUserId, queueBackgroundEntry]);

  // Keep the active creator synchronized with the backend when returning to
  // the pane or switching to a Reel.
  useEffect(() => {
    if (
      !currentUserId ||
      !isActive ||
      !activeAuthorId ||
      activeAuthorId === currentUserId
    ) {
      return;
    }
    const seqAtStart = friendshipSeqRef.current.get(activeAuthorId) ?? 0;
    const versionAtStart = getFriendshipPairVersion(
      currentUserId,
      activeAuthorId,
    );
    void runDeduped(`friendship:status:${activeAuthorId}`, () =>
      getFriendshipStatus(activeAuthorId),
    )
      .then((result) => {
        if (
          (friendshipSeqRef.current.get(activeAuthorId) ?? 0) !== seqAtStart ||
          getFriendshipPairVersion(currentUserId, activeAuthorId) !==
            versionAtStart ||
          friendshipActingRef.current.has(activeAuthorId)
        ) {
          return;
        }
        const nextEntry: PostFriendshipEntry = {
          status: result.status,
          requestId: result.requestId,
        };
        const current = friendshipByUserRef.current.get(activeAuthorId);
        const changed =
          current?.status !== nextEntry.status ||
          current?.requestId !== nextEntry.requestId;
        applyEntry(activeAuthorId, nextEntry);
        if (changed) {
          upsertCachedFriendshipStatus(
            currentUserId,
            activeAuthorId,
            nextEntry,
            { authoritative: true },
          );
        }
        seedMutualUsageFromResponse(currentUserId, result.rateLimit);
      })
      .catch(() => undefined);
  }, [activeAuthorId, applyEntry, currentUserId, isActive]);

  const commitAuthoritativeEntry = useCallback(
    (authorId: string, entry: PostFriendshipEntry) => {
      applyEntry(authorId, entry);
      upsertCachedFriendshipStatus(currentUserId, authorId, entry, {
        authoritative: true,
      });
    },
    [applyEntry, currentUserId],
  );

  const handleFriendshipPress = useCallback(
    (authorId: string) => {
      if (!authorId || authorId === currentUserId) return;
      if (friendshipActingRef.current.has(authorId)) return;
      const currentEntry = friendshipByUserRef.current.get(authorId);
      if (!currentEntry || currentEntry.status === "mutual") return;

      friendshipActingRef.current.add(authorId);
      setFriendshipActingIds((prev) => new Set(prev).add(authorId));

      void (async () => {
        try {
          if (currentEntry.status === "pending_outgoing") {
            let requestId = currentEntry.requestId;
            if (!requestId) {
              try {
                const fresh = await getFriendshipStatus(authorId);
                if (fresh.status !== "pending_outgoing") {
                  commitAuthoritativeEntry(authorId, {
                    status: fresh.status,
                    requestId: fresh.requestId,
                  });
                  return;
                }
                requestId = fresh.requestId;
              } catch (err) {
                notifyError(
                  "Cancel Request",
                  err,
                  "Could not cancel request. Please try again.",
                );
                return;
              }
              if (!requestId) {
                notifyError(
                  "Cancel Request",
                  null,
                  "Could not cancel request. Please try again.",
                );
                return;
              }
            }
            bumpSeq(authorId);
            try {
              await cancelMutualRequest(requestId);
              commitAuthoritativeEntry(authorId, {
                status: "none",
                requestId: null,
              });
            } catch (err) {
              notifyError(
                "Cancel Request",
                err,
                "Could not cancel request. Please try again.",
              );
            }
            return;
          }

          if (currentEntry.status === "pending_incoming") {
            let requestId = currentEntry.requestId;
            if (!requestId) {
              try {
                const fresh = await getFriendshipStatus(authorId);
                if (fresh.status !== "pending_incoming") {
                  commitAuthoritativeEntry(authorId, {
                    status: fresh.status,
                    requestId: fresh.requestId,
                  });
                  return;
                }
                requestId = fresh.requestId;
              } catch (err) {
                notifyError(
                  "Mutual",
                  err,
                  "Could not accept mutual request. Please try again.",
                );
                return;
              }
              if (!requestId) {
                notifyError(
                  "Mutual",
                  null,
                  "Could not accept mutual request. Please try again.",
                );
                return;
              }
            }
            bumpSeq(authorId);
            try {
              await acceptMutualRequest(requestId);
              commitAuthoritativeEntry(authorId, {
                status: "mutual",
                requestId: null,
              });
            } catch (err) {
              notifyError(
                "Mutual",
                err,
                "Could not accept mutual request. Please try again.",
              );
            }
            return;
          }

          bumpSeq(authorId);
          try {
            const result = await sendMutualRequest(authorId);
            commitAuthoritativeEntry(authorId, {
              status: result.status,
              requestId: result.requestId,
            });
            if (recordMutualSendSuccessForUser(currentUserId, result.rateLimit)) {
              Alert.alert("Mutual", MUTUAL_WEEKLY_APPROACHING_MESSAGE);
            }
          } catch (err) {
            notifyError(
              "Mutual",
              err,
              "Could not send mutual request. Please try again.",
              true,
            );
          }
        } finally {
          clearActing(authorId);
        }
      })();
    },
    [
      bumpSeq,
      clearActing,
      commitAuthoritativeEntry,
      currentUserId,
      notifyError,
    ],
  );

  const requestUnmutual = useCallback(
    (authorId: string, authorName: string | null | undefined) => {
      if (!authorId || authorId === currentUserId) return;
      if (friendshipActingRef.current.has(authorId)) return;
      const currentEntry = friendshipByUserRef.current.get(authorId);
      if (!currentEntry || currentEntry.status !== "mutual") return;

      Alert.alert(
        "Unmutual",
        `Remove ${authorName ?? "this user"} from your Mutual connections?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Unmutual",
            style: "destructive",
            onPress: () => {
              if (friendshipActingRef.current.has(authorId)) return;
              friendshipActingRef.current.add(authorId);
              setFriendshipActingIds((prev) => new Set(prev).add(authorId));
              void (async () => {
                try {
                  bumpSeq(authorId);
                  await unmutualUser(authorId);
                  commitAuthoritativeEntry(authorId, {
                    status: "none",
                    requestId: null,
                  });
                } catch (err) {
                  notifyError(
                    "Unmutual",
                    err,
                    "Could not unmutual. Please try again.",
                  );
                } finally {
                  clearActing(authorId);
                }
              })();
            },
          },
        ],
      );
    },
    [
      bumpSeq,
      clearActing,
      commitAuthoritativeEntry,
      currentUserId,
      notifyError,
    ],
  );

  return {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress,
    requestUnmutual,
  };
}
