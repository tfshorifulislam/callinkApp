import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { Dimensions, type View } from "react-native";

import {
  FEED_VIDEO_SETTLE_MS,
  hasSettledFeedVideoRect,
  selectActiveFeedVideo,
  type FeedVideoRect,
} from "@/components/feed/feed-video-selection";

/**
 * Owns feed video autoplay selection. At most one video is active and mounted
 * at any time. A candidate must stay within the settle travel threshold for
 * 100ms, so fast flings never instantiate native players for passing videos.
 */
export function useFeedActiveVideo(enabled: boolean) {
  const viewsRef = useRef<Map<string, ComponentRef<typeof View>>>(new Map());
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const pendingIdRef = useRef<string | null>(null);
  const pendingRectRef = useRef<FeedVideoRect | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const measureSeqRef = useRef(0);
  const enabledRef = useRef(enabled);
  const lastCheckMsRef = useRef(0);
  const trailingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activateRafRef = useRef<number | null>(null);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  const cancelPending = useCallback(() => {
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (activateRafRef.current !== null) {
      cancelAnimationFrame(activateRafRef.current);
      activateRafRef.current = null;
    }
    pendingIdRef.current = null;
    pendingRectRef.current = null;
  }, []);

  const clearActive = useCallback(() => {
    if (activeIdRef.current === null) return;
    activeIdRef.current = null;
    setActiveVideoId(null);
  }, []);

  const measureRect = useCallback(
    (view: ComponentRef<typeof View>): Promise<FeedVideoRect | null> =>
      new Promise((resolve) => {
        try {
          view.measureInWindow((x, y, width, height) => {
            const valid =
              Number.isFinite(x) &&
              Number.isFinite(y) &&
              Number.isFinite(width) &&
              Number.isFinite(height) &&
              width > 0 &&
              height > 0;
            resolve(valid ? { x, y, width, height } : null);
          });
        } catch {
          resolve(null);
        }
      }),
    [],
  );

  const settleRef = useRef<() => Promise<void>>(async () => {});

  const activateCandidateIfSettled = useCallback(async () => {
    settleTimerRef.current = null;
    const candidateId = pendingIdRef.current;
    if (!enabledRef.current || !candidateId) {
      cancelPending();
      return;
    }
    const view = viewsRef.current.get(candidateId);
    if (!view) {
      cancelPending();
      return;
    }
    const rect = await measureRect(view);
    if (!rect || pendingIdRef.current !== candidateId || !enabledRef.current) {
      cancelPending();
      return;
    }
    const { width, height } = Dimensions.get("window");
    if (
      selectActiveFeedVideo([{ id: candidateId, rect }], width, height) !==
      candidateId
    ) {
      cancelPending();
      return;
    }
    if (!hasSettledFeedVideoRect(pendingRectRef.current, rect)) {
      pendingRectRef.current = rect;
      settleTimerRef.current = setTimeout(() => {
        void settleRef.current();
      }, FEED_VIDEO_SETTLE_MS);
      return;
    }
    cancelPending();
    activateRafRef.current = requestAnimationFrame(() => {
      activateRafRef.current = null;
      if (!enabledRef.current || !viewsRef.current.has(candidateId)) return;
      activeIdRef.current = candidateId;
      setActiveVideoId(candidateId);
    });
  }, [cancelPending, measureRect]);

  useEffect(() => {
    settleRef.current = activateCandidateIfSettled;
  }, [activateCandidateIfSettled]);

  const updateActiveVideoRef = useRef<() => Promise<void>>(async () => {});

  const updateActiveVideo = useCallback(async () => {
    if (!enabledRef.current) {
      cancelPending();
      clearActive();
      return;
    }
    if (viewsRef.current.size === 0) {
      cancelPending();
      clearActive();
      return;
    }

    const now = Date.now();
    const sinceLast = now - lastCheckMsRef.current;
    if (sinceLast < FEED_VIDEO_SETTLE_MS) {
      if (trailingTimerRef.current === null) {
        trailingTimerRef.current = setTimeout(() => {
          trailingTimerRef.current = null;
          void updateActiveVideoRef.current();
        }, FEED_VIDEO_SETTLE_MS - sinceLast);
      }
      return;
    }
    lastCheckMsRef.current = now;

    if (!enabledRef.current) {
      cancelPending();
      clearActive();
      return;
    }

    const seq = ++measureSeqRef.current;
    const entries = Array.from(viewsRef.current.entries());
    if (entries.length === 0) {
      cancelPending();
      clearActive();
      return;
    }

    const measured = await Promise.all(
      entries.map(async ([id, view]) => ({ id, rect: await measureRect(view) })),
    );
    if (seq !== measureSeqRef.current || !enabledRef.current) return;

    const valid = measured.filter(
      (entry): entry is { id: string; rect: FeedVideoRect } =>
        entry.rect !== null,
    );
    const { width, height } = Dimensions.get("window");
    const candidateId = selectActiveFeedVideo(valid, width, height);

    if (candidateId === activeIdRef.current) {
      cancelPending();
      return;
    }

    cancelPending();
    if (activeIdRef.current !== null) {
      activeIdRef.current = null;
      setActiveVideoId(null);
    }
    if (candidateId !== null) {
      const rect = valid.find((entry) => entry.id === candidateId)?.rect;
      if (!rect) return;
      pendingIdRef.current = candidateId;
      pendingRectRef.current = rect;
      settleTimerRef.current = setTimeout(() => {
        void settleRef.current();
      }, FEED_VIDEO_SETTLE_MS);
    }
  }, [cancelPending, clearActive, measureRect]);

  useEffect(() => {
    updateActiveVideoRef.current = updateActiveVideo;
  }, [updateActiveVideo]);

  const registerVideoSurface = useCallback(
    (postId: string, ref: ComponentRef<typeof View> | null) => {
      if (ref) {
        if (viewsRef.current.get(postId) === ref) return;
        const wasEmpty = viewsRef.current.size === 0;
        viewsRef.current.set(postId, ref);
        if (wasEmpty && enabledRef.current) void updateActiveVideo();
        return;
      }
      viewsRef.current.delete(postId);
      if (pendingIdRef.current === postId) cancelPending();
      if (activeIdRef.current === postId) clearActive();
    },
    [cancelPending, clearActive, updateActiveVideo],
  );

  useEffect(() => {
    if (!enabled) {
      cancelPending();
      clearActive();
      return;
    }
    const timer = setTimeout(() => {
      void updateActiveVideo();
    }, 60);
    return () => clearTimeout(timer);
  }, [clearActive, cancelPending, enabled, updateActiveVideo]);

  useEffect(() => {
    return () => {
      cancelPending();
      if (trailingTimerRef.current !== null) {
        clearTimeout(trailingTimerRef.current);
        trailingTimerRef.current = null;
      }
      activeIdRef.current = null;
    };
  }, [cancelPending]);

  return {
    activeVideoId: enabled ? activeVideoId : null,
    registerVideoSurface,
    updateActiveVideo,
  };
}
