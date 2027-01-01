import { useCallback, useEffect, useRef, useState } from "react";

import {
  followUser,
  getSuggestedFollows,
  showFollowErrorAlert,
  type FollowUserItem,
} from "@/services/api/follows.api";
import {
  getSuggestedFollowsCacheEntry,
  getSuggestedFollowsCacheKey,
  hasAttemptedSuggestedFollowsLoad,
  isSuggestedFollowsLoadInFlight,
  loadSuggestedFollowsBatch,
  markSuggestedFollowsFollowed,
  shouldFetchSuggestedFollowsBatch,
  type SuggestedFollowsCacheEntry,
} from "@/services/cache/suggested-follows-cache";

const EMPTY_ITEMS: FollowUserItem[] = [];

export function useSuggestedFollows({
  currentUserId,
  feedSessionKey,
}: {
  currentUserId: string;
  feedSessionKey: string;
}) {
  const cacheKey = currentUserId
    ? getSuggestedFollowsCacheKey(currentUserId, feedSessionKey)
    : "";
  const [entry, setEntry] = useState<SuggestedFollowsCacheEntry | null>(() =>
    currentUserId
      ? getSuggestedFollowsCacheEntry(currentUserId, feedSessionKey)
      : null
  );
  const [stateCacheKey, setStateCacheKey] = useState(cacheKey);
  const [actingIds, setActingIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const actingRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const activeKeyRef = useRef(cacheKey);

  if (stateCacheKey !== cacheKey) {
    setStateCacheKey(cacheKey);
    setEntry(
      currentUserId
        ? getSuggestedFollowsCacheEntry(currentUserId, feedSessionKey)
        : null
    );
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeKeyRef.current = cacheKey;
  }, [cacheKey]);

  useEffect(() => {
    if (!currentUserId) return;
    const cached = getSuggestedFollowsCacheEntry(
      currentUserId,
      feedSessionKey
    );
    if (!shouldFetchSuggestedFollowsBatch(cached)) return;
    if (
      hasAttemptedSuggestedFollowsLoad(currentUserId, feedSessionKey) &&
      !isSuggestedFollowsLoadInFlight(currentUserId, feedSessionKey)
    ) {
      return;
    }

    let cancelled = false;
    void loadSuggestedFollowsBatch({
      userId: currentUserId,
      feedSessionKey,
      fetcher: getSuggestedFollows,
    })
      .then((next) => {
        if (!cancelled && activeKeyRef.current === cacheKey) {
          setEntry(next);
        }
      })
      .catch(() => {
        // Keep the previous batch; failed loads are not retried on focus/scroll.
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, currentUserId, feedSessionKey]);

  const handleFollow = useCallback(
    async (targetUserId: string) => {
      if (!currentUserId || !targetUserId) return;
      if (actingRef.current.has(targetUserId)) return;

      const cached = getSuggestedFollowsCacheEntry(
        currentUserId,
        feedSessionKey
      );
      const target = cached?.items.find(
        (item) => item.user.id === targetUserId
      );
      if (!target || target.isFollowing) return;

      const keyAtStart = getSuggestedFollowsCacheKey(
        currentUserId,
        feedSessionKey
      );
      actingRef.current.add(targetUserId);
      setActingIds((prev) => {
        const next = new Set(prev);
        next.add(targetUserId);
        return next;
      });

      try {
        const result = await followUser(targetUserId);
        const updated = markSuggestedFollowsFollowed(
          currentUserId,
          feedSessionKey,
          targetUserId,
          { isFollowing: result.isFollowing, status: result.status }
        );
        if (
          mountedRef.current &&
          updated &&
          activeKeyRef.current === keyAtStart
        ) {
          setEntry(updated);
        }

        if (updated && shouldFetchSuggestedFollowsBatch(updated)) {
          void loadSuggestedFollowsBatch({
            userId: currentUserId,
            feedSessionKey,
            fetcher: getSuggestedFollows,
          })
            .then((next) => {
              if (
                mountedRef.current &&
                activeKeyRef.current === keyAtStart
              ) {
                setEntry(next);
              }
            })
            .catch(() => {
              // The completed batch stays visible until the next exhaustion.
            });
        }
      } catch (err) {
        showFollowErrorAlert(err, false);
      } finally {
        actingRef.current.delete(targetUserId);
        if (mountedRef.current) {
          setActingIds((prev) => {
            if (!prev.has(targetUserId)) return prev;
            const next = new Set(prev);
            next.delete(targetUserId);
            return next;
          });
        }
      }
    },
    [currentUserId, feedSessionKey]
  );

  return {
    items: entry?.items ?? EMPTY_ITEMS,
    actingIds,
    handleFollow,
  };
}
