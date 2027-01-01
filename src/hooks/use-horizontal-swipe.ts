import { useCallback, useEffect, useRef } from 'react';
import type { NativeTouchEvent, ViewProps } from 'react-native';

export type HorizontalSwipeInfo = {
  /** 'left' = finger moved toward the left edge (next page/tab). */
  direction: 'left' | 'right';
  /** Signed horizontal displacement in px (negative when swiping left). */
  dx: number;
  /** Signed vertical displacement in px. */
  dy: number;
  durationMs: number;
  /** Average horizontal velocity in px/ms (signed). */
  velocityX: number;
};

export type HorizontalSwipeOptions = {
  /** When false, touch tracking is skipped and no swipes are reported. Default true. */
  enabled?: boolean;
  /** Minimum |dx| in px before a swipe counts. Default 70. */
  minDistance?: number;
  /** Require |dx| >= dominanceRatio * |dy| (rejects vertical scrolls). Default 1.8. */
  dominanceRatio?: number;
  /** Reject slow drags longer than this (protects seekbars/scrubbing). Default 600. */
  maxDurationMs?: number;
};

type TouchPoint = { x: number; y: number; t: number };

function pointFromEvent(event: { nativeEvent: NativeTouchEvent }): TouchPoint | null {
  const native = event.nativeEvent;
  const touch =
    native.changedTouches?.[0] ??
    (native as unknown as { pageX?: number; pageY?: number });
  const x = typeof touch.pageX === 'number' ? touch.pageX : native.pageX;
  const y = typeof touch.pageY === 'number' ? touch.pageY : native.pageY;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  return { x, y, t: Date.now() };
}

/**
 * Passive horizontal-swipe detection for a container View.
 *
 * Uses onTouchStart/Move/End (observation only — never claims the
 * responder), so child buttons, text inputs, FlatList/ScrollView
 * scrolling and media controls keep working exactly as before. A swipe
 * is reported on touch-end only when it is quick, predominantly
 * horizontal, and beyond the minimum distance; ordinary taps and
 * vertical scrolls are ignored.
 *
 * Spread the result onto a View:
 *   const swipeHandlers = useHorizontalSwipe(handleSwipe);
 *   <View {...swipeHandlers}>…</View>
 */
export function useHorizontalSwipe(
  onSwipe: (info: HorizontalSwipeInfo) => void,
  options?: HorizontalSwipeOptions
): Pick<ViewProps, 'onTouchStart' | 'onTouchMove' | 'onTouchEnd'> {
  const startRef = useRef<TouchPoint | null>(null);
  const lastRef = useRef<TouchPoint | null>(null);
  const multiTouchRef = useRef(false);

  const callbackRef = useRef(onSwipe);
  const optionsRef = useRef(options);
  // Sync latest callback/options after commit (touch handlers only fire
  // on user interaction afterwards, so an effect is always in time).
  useEffect(() => {
    callbackRef.current = onSwipe;
  }, [onSwipe]);
  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const onTouchStart = useCallback(
    (event: { nativeEvent: NativeTouchEvent }) => {
      if (optionsRef.current?.enabled === false) {
        startRef.current = null;
        lastRef.current = null;
        multiTouchRef.current = false;
        return;
      }
      if ((event.nativeEvent.touches?.length ?? 1) > 1) {
        multiTouchRef.current = true;
        startRef.current = null;
        lastRef.current = null;
        return;
      }
      multiTouchRef.current = false;
      const point = pointFromEvent(event);
      startRef.current = point;
      lastRef.current = point;
    },
    []
  );

  const onTouchMove = useCallback(
    (event: { nativeEvent: NativeTouchEvent }) => {
      if (multiTouchRef.current) return;
      const point = pointFromEvent(event);
      if (point) lastRef.current = point;
    },
    []
  );

  const onTouchEnd = useCallback(
    (event: { nativeEvent: NativeTouchEvent }) => {
      const start = startRef.current;
      const wasMultiTouch = multiTouchRef.current;
      const enabled = optionsRef.current?.enabled !== false;
      startRef.current = null;
      lastRef.current = null;
      multiTouchRef.current = false;
      if (!enabled || !start || wasMultiTouch) return;
      if ((event.nativeEvent.touches?.length ?? 0) > 1) return;

      const end = pointFromEvent(event);
      if (!end) return;

      const opts = optionsRef.current;
      const minDistance = opts?.minDistance ?? 70;
      const dominanceRatio = opts?.dominanceRatio ?? 1.8;
      const maxDurationMs = opts?.maxDurationMs ?? 600;

      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const durationMs = Math.max(1, end.t - start.t);
      if (Math.abs(dx) < minDistance) return;
      if (Math.abs(dx) < dominanceRatio * Math.abs(dy)) return;
      if (durationMs > maxDurationMs) return;

      callbackRef.current({
        direction: dx < 0 ? 'left' : 'right',
        dx,
        dy,
        durationMs,
        velocityX: dx / durationMs,
      });
    },
    []
  );

  return { onTouchStart, onTouchMove, onTouchEnd };
}
