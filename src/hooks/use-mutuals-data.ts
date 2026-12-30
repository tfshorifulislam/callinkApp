import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "react-native";

import {
  followUser,
  listFollowers,
  listFollowing,
  unfollowUser,
  type FollowUserItem,
} from "@/services/api/follows.api";

export type FollowTabKey = "followers" | "following";

const PAGE_SIZE = 20;

export function useMutualsData(
  initialTab: FollowTabKey = "followers",
  targetUserId?: string,
) {
  const [tab, setTab] = useState<FollowTabKey>(initialTab);
  const [followers, setFollowers] = useState<FollowUserItem[]>([]);
  const [following, setFollowing] = useState<FollowUserItem[]>([]);
  const [followersPage, setFollowersPage] = useState(1);
  const [followersTotalPages, setFollowersTotalPages] = useState(1);
  const [followingPage, setFollowingPage] = useState(1);
  const [followingTotalPages, setFollowingTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [actingIds, setActingIds] = useState<Set<string>>(() => new Set());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadTab = useCallback(
    async (
      which: FollowTabKey,
      page = 1,
      mode: "initial" | "refresh" | "more" = "initial",
    ) => {
      if (mode === "initial") setLoading(true);
      if (mode === "refresh") setRefreshing(true);
      if (mode === "more") setLoadingMore(true);

      try {
        const res =
          which === "followers"
            ? await listFollowers(targetUserId || undefined, page, PAGE_SIZE)
            : await listFollowing(targetUserId || undefined, page, PAGE_SIZE);
        if (!mountedRef.current) return;

        if (which === "followers") {
          setFollowers((prev) =>
            page === 1 ? res.items : [...prev, ...res.items],
          );
          setFollowersPage(res.pagination.page);
          setFollowersTotalPages(res.pagination.totalPages);
        } else {
          setFollowing((prev) =>
            page === 1 ? res.items : [...prev, ...res.items],
          );
          setFollowingPage(res.pagination.page);
          setFollowingTotalPages(res.pagination.totalPages);
        }
      } catch {
        // Keep existing state on transient error
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [targetUserId],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadTab(tab, 1, "initial");
    }, 0);
    return () => clearTimeout(timer);
  }, [loadTab, tab]);

  const handleRefresh = useCallback(() => {
    void loadTab(tab, 1, "refresh");
  }, [loadTab, tab]);

  const handleLoadMore = useCallback(() => {
    if (loadingMore) return;
    if (tab === "followers" && followersPage < followersTotalPages) {
      void loadTab("followers", followersPage + 1, "more");
    } else if (tab === "following" && followingPage < followingTotalPages) {
      void loadTab("following", followingPage + 1, "more");
    }
  }, [
    followersPage,
    followersTotalPages,
    followingPage,
    followingTotalPages,
    loadTab,
    loadingMore,
    tab,
  ]);

  const handleToggleFollow = useCallback(async (item: FollowUserItem) => {
    const userId = item.user.id;
    setActingIds((prev) => new Set(prev).add(userId));
    try {
      const updated = item.isFollowing
        ? await unfollowUser(userId)
        : await followUser(userId);

      if (!mountedRef.current) return;

      const patchList = (list: FollowUserItem[]) =>
        list.map((row) =>
          row.user.id === userId
            ? {
                ...row,
                isFollowing: updated.isFollowing,
                followsMe: updated.followsMe,
                followStatus: updated.status,
              }
            : row,
        );

      setFollowers(patchList);
      setFollowing(patchList);
    } catch (err) {
      Alert.alert(
        item.isFollowing ? "Unfollow" : "Follow",
        err instanceof Error
          ? err.message
          : "Could not update follow status. Please try again.",
      );
    } finally {
      if (mountedRef.current) {
        setActingIds((prev) => {
          const next = new Set(prev);
          next.delete(userId);
          return next;
        });
      }
    }
  }, []);

  return {
    tab,
    setTab,
    items: tab === "followers" ? followers : following,
    loading,
    refreshing,
    loadingMore,
    actingIds,
    handleRefresh,
    handleLoadMore,
    handleToggleFollow,
  };
}
