import { usePathname } from "expo-router";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Animated,
  Easing,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

/**
 * Shared scroll-aware visibility for the bottom navbar.
 *
 * One mechanism for every screen that renders BottomNavBar (home shell
 * panes + Mutual page): primary page scrollers feed scroll events via
 * `useNavBarScrollHandler(sourceId)`; the provider tracks direction
 * against an anchor offset and slides the bar out/in with a small
 * height collapse so content reclaims the freed space. Only events
 * from the currently active page (`activateSource` from the home
 * shell, or the Mutual route) are honored — stale events from
 * previously active, still-mounted panes are ignored, and switching
 * pages resets the bar to visible with a fresh baseline.
 *
 * `scrollEventThrottle={16}` is expected on integrated scrollers.
 */

const SCROLL_THRESHOLD = 8;
const ANIMATION_DURATION = 220;

type ScrollHandler = (
  event: NativeSyntheticEvent<NativeScrollEvent>
) => void;

type NavBarActionsValue = {
  /** Marks `sourceId` as the active page and resets bar visibility. */
  activateSource: (sourceId: string) => void;
  handleScroll: (sourceId: string, event: NativeSyntheticEvent<NativeScrollEvent>) => void;
};

type NavBarStateValue = {
  /** 0 = fully shown, 1 = fully hidden. */
  hiddenProgress: Animated.Value;
  /** Measured natural bar height (seeded with the bar's current 72). */
  barHeight: Animated.Value;
  setBarHeight: (height: number) => void;
};

const NavBarActionsContext = createContext<NavBarActionsValue | null>(null);
const NavBarStateContext = createContext<NavBarStateValue | null>(null);

export function useNavBarActions(): NavBarActionsValue | null {
  return useContext(NavBarActionsContext);
}

export function useNavBarState(): NavBarStateValue | null {
  return useContext(NavBarStateContext);
}

/**
 * Stable `onScroll` for a page's primary scroller. No-ops outside the
 * provider and for events from pages that are not currently active.
 */
export function useNavBarScrollHandler(sourceId: string): ScrollHandler {
  const actions = useContext(NavBarActionsContext);
  return useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      actions?.handleScroll(sourceId, event);
    },
    [actions, sourceId]
  );
}

export function NavBarVisibilityProvider({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [tabSource, setTabSource] = useState("status");
  // Stable Animated.Values held in state (lazy init, never replaced) —
  // safe to share through context without ref access during render.
  const [hiddenProgress] = useState(() => new Animated.Value(0));
  const [barHeight] = useState(() => new Animated.Value(72));
  const animationRef = useRef<Animated.CompositeAnimation | null>(null);
  const anchorYRef = useRef<number | null>(null);
  const hiddenRef = useRef(false);
  const effectiveSourceRef = useRef<string | null>(null);

  // The home shell (index) reports its active tab here; the Mutual
  // route always wins while it is on screen. Any other route has no
  // bottom navbar, so every source is inactive there.
  const effectiveSource =
    pathname === "/mutual"
      ? "mutual"
      : pathname === "/"
        ? tabSource
        : null;

  useEffect(() => {
    effectiveSourceRef.current = effectiveSource;
  }, [effectiveSource]);

  const animateTo = useCallback(
    (toValue: number) => {
      animationRef.current?.stop();
      animationRef.current = Animated.timing(hiddenProgress, {
        toValue,
        duration: ANIMATION_DURATION,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: false,
      });
      animationRef.current.start();
    },
    [hiddenProgress]
  );

  const resetToVisible = useCallback(() => {
    anchorYRef.current = null;
    hiddenRef.current = false;
    animateTo(0);
  }, [animateTo]);

  // New page becomes active (route or tab switch): consistent visible
  // start, fresh scroll baseline — stale offsets never carry over.
  useEffect(() => {
    resetToVisible();
  }, [effectiveSource, resetToVisible]);

  const activateSource = useCallback(
    (sourceId: string) => {
      setTabSource(sourceId);
      // Covers same-source pane swaps (own profile <-> viewed profile)
      // where the effective source value does not change.
      resetToVisible();
    },
    [resetToVisible]
  );

  const handleScroll = useCallback(
    (
      sourceId: string,
      event: NativeSyntheticEvent<NativeScrollEvent>
    ) => {
      if (sourceId !== effectiveSourceRef.current) return;
      const y = event.nativeEvent.contentOffset.y;
      if (anchorYRef.current === null) {
        anchorYRef.current = y;
        return;
      }
      const dy = y - anchorYRef.current;
      if (!hiddenRef.current) {
        if (dy > SCROLL_THRESHOLD) {
          hiddenRef.current = true;
          animateTo(1);
          anchorYRef.current = y;
        } else if (dy < 0) {
          anchorYRef.current = y;
        }
      } else {
        if (dy < -SCROLL_THRESHOLD) {
          hiddenRef.current = false;
          animateTo(0);
          anchorYRef.current = y;
        } else if (dy > 0) {
          anchorYRef.current = y;
        }
      }
    },
    [animateTo]
  );

  const setBarHeight = useCallback(
    (height: number) => {
      if (height > 0) {
        barHeight.setValue(height);
      }
    },
    [barHeight]
  );

  const actionsValue = useMemo<NavBarActionsValue>(
    () => ({ activateSource, handleScroll }),
    [activateSource, handleScroll]
  );

  const stateValue = useMemo<NavBarStateValue>(
    () => ({ hiddenProgress, barHeight, setBarHeight }),
    [hiddenProgress, barHeight, setBarHeight]
  );

  return (
    <NavBarActionsContext.Provider value={actionsValue}>
      <NavBarStateContext.Provider value={stateValue}>
        {children}
      </NavBarStateContext.Provider>
    </NavBarActionsContext.Provider>
  );
}
