import { useCallback, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

const TOP_SHOW_OFFSET = 24;
const SCROLL_DELTA_THRESHOLD = 14;

/**
 * Tracks vertical scroll direction with a movement threshold so the
 * BottomNavBar hides on downward scroll, reveals on upward scroll or
 * when returning to the top, and ignores tiny scroll jitter.
 */
export function useBottomNavScroll() {
  const [navVisible, setNavVisible] = useState(true);
  const lastOffsetYRef = useRef(0);
  const anchorOffsetYRef = useRef(0);
  const visibleRef = useRef(true);

  const showNav = useCallback(() => {
    if (!visibleRef.current) {
      visibleRef.current = true;
      setNavVisible(true);
    }
  }, []);

  const hideNav = useCallback(() => {
    if (visibleRef.current) {
      visibleRef.current = false;
      setNavVisible(false);
    }
  }, []);

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      if (y <= TOP_SHOW_OFFSET) {
        lastOffsetYRef.current = Math.max(0, y);
        anchorOffsetYRef.current = Math.max(0, y);
        showNav();
        return;
      }

      const deltaFromLast = y - lastOffsetYRef.current;
      if (
        (deltaFromLast > 0 && y < anchorOffsetYRef.current) ||
        (deltaFromLast < 0 && y > anchorOffsetYRef.current)
      ) {
        anchorOffsetYRef.current = y;
      }
      lastOffsetYRef.current = y;

      const deltaFromAnchor = y - anchorOffsetYRef.current;
      if (deltaFromAnchor >= SCROLL_DELTA_THRESHOLD) {
        anchorOffsetYRef.current = y;
        hideNav();
      } else if (deltaFromAnchor <= -SCROLL_DELTA_THRESHOLD) {
        anchorOffsetYRef.current = y;
        showNav();
      }
    },
    [hideNav, showNav],
  );

  const resetNavScroll = useCallback(() => {
    lastOffsetYRef.current = 0;
    anchorOffsetYRef.current = 0;
    showNav();
  }, [showNav]);

  return { navVisible, handleScroll, showNav, resetNavScroll };
}
