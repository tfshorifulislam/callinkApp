import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import { ApiError } from "@/services/api/client";
import {
  acceptMutualRequest,
  cancelMutualRequest,
  getApproachingMutualLimitWarnings,
  getFriendshipRateLimitMessage,
  getFriendshipStatus,
  MUTUAL_WEEKLY_APPROACHING_MESSAGE,
  sendMutualRequest,
  unmutualUser,
  usageFromRateLimitSummary,
  type FriendshipStatusKind,
  type MutualRateLimitSummary,
  type MutualSendUsage,
} from "@/services/api/friendships.api";
import {
  getMemoryCachedFriendshipStatuses,
  loadCachedFriendshipStatuses,
  runDeduped,
  saveCachedFriendshipStatuses,
  type CachedFriendshipStatuses,
} from "@/services/cache/offline-cache";

export type PostFriendshipStatus = FriendshipStatusKind | "error";

export type PostFriendshipEntry = {
  status: PostFriendshipStatus;
  requestId: string | null;
};

type MutualUsageState = MutualSendUsage & {
  weeklyWarned: boolean;
};

type UsePostFriendshipsParams = {
  currentUserId: string;
  authorIds: readonly string[];
  activeAuthorId?: string | null;
  isActive?: boolean;
};

/**
 * Shared author friendship state, caching, rate-limit warnings, and request
 * mutations (send, cancel, accept, unmutual) for feed items.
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
  const mutualSendUsageRef = useRef<Map<string, MutualUsageState>>(new Map());
  const friendshipCacheReadyRef = useRef(false);
  const pendingEntriesRef = useRef<Record<string, PostFriendshipEntry>>({});
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const getMutualUsageState = useCallback(
    (userKey: string): MutualUsageState => {
      const existing = mutualSendUsageRef.current.get(userKey);
      if (existing) return existing;
      const created: MutualUsageState = {
        weeklyUsed: 0,
        weeklyWarned: false,
      };
      mutualSendUsageRef.current.set(userKey, created);
      return created;
    },
    [],
  );

  const seedMutualUsage = useCallback(
    (summary: MutualRateLimitSummary | undefined) => {
      if (!currentUserId || !summary) return;
      const seeded = usageFromRateLimitSummary(summary);
      if (seeded.weeklyUsed === undefined) return;
      const prev = getMutualUsageState(currentUserId);
      mutualSendUsageRef.current.set(currentUserId, {
        ...prev,
        weeklyUsed: seeded.weeklyUsed ?? prev.weeklyUsed,
      });
    },
    [currentUserId, getMutualUsageState],
  );

  const recordMutualSendSuccess = useCallback(
    (summary: MutualRateLimitSummary | undefined) => {
      if (!currentUserId) return;
      const prev = getMutualUsageState(currentUserId);
      const seeded = usageFromRateLimitSummary(summary);
      const weeklyUsed = seeded.weeklyUsed ?? prev.weeklyUsed + 1;
      const approaching = getApproachingMutualLimitWarnings({
        weeklyUsed,
      });
      const newWeeklyWarning = approaching.weekly && !prev.weeklyWarned;
      mutualSendUsageRef.current.set(currentUserId, {
        weeklyUsed,
        weeklyWarned: prev.weeklyWarned || approaching.weekly,
      });
      if (newWeeklyWarning) {
        Alert.alert("Mutual", MUTUAL_WEEKLY_APPROACHING_MESSAGE);
      }
    },
    [currentUserId, getMutualUsageState],
  );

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

  // Seed from shared RAM + disk friendship cache so known authors render immediately.
  useEffect(() => {
    let active = true;
    const seed = (record: CachedFriendshipStatuses | null) => {
      if (record) {
        for (const [authorId, entry] of Object.entries(record)) {
          if (!authorId || authorId === currentUserId) continue;
          if (friendshipByUserRef.current.has(authorId)) continue;
          if (!entry || typeof entry.status !== "string") continue;
          queueBackgroundEntry(authorId, {
            status: entry.status as PostFriendshipStatus,
            requestId:
              typeof entry.requestId === "string" ? entry.requestId : null,
          });
        }
      }
      friendshipCacheReadyRef.current = true;
    };
    const memoryRecord = getMemoryCachedFriendshipStatuses(currentUserId);
    if (memoryRecord) seed(memoryRecord);
    void loadCachedFriendshipStatuses(currentUserId).then((record) => {
      if (active) seed(record);
    });
    return () => {
      active = false;
    };
  }, [currentUserId, queueBackgroundEntry]);

  // Persist updates back into the shared friendship cache (debounced).
  useEffect(() => {
    if (!friendshipCacheReadyRef.current) return;
    const timer = setTimeout(() => {
      void saveCachedFriendshipStatuses(currentUserId, friendshipByUser);
    }, 500);
    return () => clearTimeout(timer);
  }, [currentUserId, friendshipByUser]);

  // Fetch friendship status once per unique author in the feed.
  useEffect(() => {
    if (authorIds.length === 0) return;
    for (const authorId of authorIds) {
      if (!authorId || authorId === currentUserId) continue;
      if (friendshipRequestedRef.current.has(authorId)) continue;
      friendshipRequestedRef.current.add(authorId);
      const seqAtStart = friendshipSeqRef.current.get(authorId) ?? 0;
      void runDeduped(`friendship:status:${authorId}`, () =>
        getFriendshipStatus(authorId),
      )
        .then((result) => {
          if ((friendshipSeqRef.current.get(authorId) ?? 0) !== seqAtStart) {
            return;
          }
          queueBackgroundEntry(authorId, {
            status: result.status,
            requestId: result.requestId,
          });
          seedMutualUsage(result.rateLimit);
        })
        .catch(() => {
          if ((friendshipSeqRef.current.get(authorId) ?? 0) !== seqAtStart) {
            return;
          }
          friendshipRequestedRef.current.delete(authorId);
          queueBackgroundEntry(authorId, {
            status: "error",
            requestId: null,
          });
        });
    }
  }, [authorIds, currentUserId, queueBackgroundEntry, seedMutualUsage]);

  // Keep the active creator synchronized when returning to the pane or switching to a Reel.
  useEffect(() => {
    if (!isActive || !activeAuthorId || activeAuthorId === currentUserId) {
      return;
    }
    const cached = getMemoryCachedFriendshipStatuses(currentUserId);
    if (cached && cached[activeAuthorId]) {
      const cachedEntry = cached[activeAuthorId];
      if (
        cachedEntry &&
        typeof cachedEntry.status === "string" &&
        !friendshipActingRef.current.has(activeAuthorId)
      ) {
        applyEntry(activeAuthorId, {
          status: cachedEntry.status as PostFriendshipStatus,
          requestId:
            typeof cachedEntry.requestId === "string"
              ? cachedEntry.requestId
              : null,
        });
      }
    }
    const seqAtStart = friendshipSeqRef.current.get(activeAuthorId) ?? 0;
    void runDeduped(`friendship:status:${activeAuthorId}`, () =>
      getFriendshipStatus(activeAuthorId),
    )
      .then((result) => {
        if (
          (friendshipSeqRef.current.get(activeAuthorId) ?? 0) !== seqAtStart ||
          friendshipActingRef.current.has(activeAuthorId)
        ) {
          return;
        }
        applyEntry(activeAuthorId, {
          status: result.status,
          requestId: result.requestId,
        });
        seedMutualUsage(result.rateLimit);
      })
      .catch(() => undefined);
  }, [activeAuthorId, applyEntry, currentUserId, isActive, seedMutualUsage]);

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
                  applyEntry(authorId, {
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
              applyEntry(authorId, { status: "none", requestId: null });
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
                  applyEntry(authorId, {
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
                  "Could not send mutual request. Please try again.",
                );
                return;
              }
              if (!requestId) {
                notifyError(
                  "Mutual",
                  null,
                  "Could not send mutual request. Please try again.",
                );
                return;
              }
            }
            bumpSeq(authorId);
            try {
              await acceptMutualRequest(requestId);
              applyEntry(authorId, { status: "mutual", requestId: null });
            } catch (err) {
              notifyError(
                "Mutual",
                err,
                "Could not send mutual request. Please try again.",
              );
            }
            return;
          }

          bumpSeq(authorId);
          try {
            const result = await sendMutualRequest(authorId);
            applyEntry(authorId, {
              status: result.status,
              requestId: result.requestId,
            });
            recordMutualSendSuccess(result.rateLimit);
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
      applyEntry,
      bumpSeq,
      clearActing,
      currentUserId,
      notifyError,
      recordMutualSendSuccess,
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
                  applyEntry(authorId, { status: "none", requestId: null });
                } catch (err) {
                  applyEntry(authorId, currentEntry);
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
    [applyEntry, bumpSeq, clearActing, currentUserId, notifyError],
  );

  return {
    friendshipByUser,
    friendshipActingIds,
    handleFriendshipPress,
    requestUnmutual,
  };
}
