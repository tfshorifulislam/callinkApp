export const POSTER_FADE_DURATION_MS = 160;
const ASPECT_RATIO_EPSILON = 0.02;

export type VideoPosterOverlayInput = {
  hasRenderedFirstFrame: boolean;
  hasPosterSource: boolean;
  playerStatus?: string;
};

/**
 * Keeps the poster/thumbnail overlay visible while the VideoView surface is
 * initializing or buffering, hiding it only after `onFirstFrameRender` confirms
 * the actual video frame is visible (or if the player enters an error state).
 */
export function shouldShowPosterOverlay({
  hasRenderedFirstFrame,
  hasPosterSource,
  playerStatus,
}: VideoPosterOverlayInput): boolean {
  if (!hasPosterSource || playerStatus === "error") {
    return false;
  }
  return !hasRenderedFirstFrame;
}

export type ResolveVideoPosterUriInput = {
  candidates: readonly (string | null | undefined)[];
  failedUris?: ReadonlySet<string>;
  canAttempt?: (uri: string) => boolean;
};

/**
 * Picks the first usable poster URI (preferring local cached WebP thumbnails),
 * skipping empty, previously failed, or blocked URIs.
 */
export function resolveVideoPosterUri({
  candidates,
  failedUris,
  canAttempt,
}: ResolveVideoPosterUriInput): string | null {
  for (const raw of candidates) {
    if (!raw || typeof raw !== "string") continue;
    const uri = raw.trim();
    if (!uri) continue;
    if (failedUris?.has(uri)) continue;
    if (canAttempt && !canAttempt(uri)) continue;
    return uri;
  }
  return null;
}

export type VideoLoadingOverlayInput = {
  hasPlayerSource: boolean;
  isActive: boolean;
  isUserPaused: boolean;
  hasFinished: boolean;
  hasRenderedFirstFrame: boolean;
  playerStatus?: string;
};

/**
 * Keeps the loading indicator visible from mount through `readyToPlay` until
 * `onFirstFrameRender` actually fires (preventing a blank gap while the
 * surface is still hidden), and also during mid-playback rebuffering.
 */
export function shouldShowVideoLoadingOverlay({
  hasPlayerSource,
  isActive,
  isUserPaused,
  hasFinished,
  hasRenderedFirstFrame,
  playerStatus,
}: VideoLoadingOverlayInput): boolean {
  if (
    !hasPlayerSource ||
    !isActive ||
    isUserPaused ||
    hasFinished ||
    playerStatus === "error"
  ) {
    return false;
  }
  return !hasRenderedFirstFrame || playerStatus === "loading";
}

/**
 * Ensures inactive video players are always muted even if the feed-level
 * mute toggle is unmuted.
 */
export function resolveEffectiveMute(muted: boolean, isActive: boolean): boolean {
  return muted || !isActive;
}

/**
 * Ensures playback only runs when the video is both active and autoplay-enabled.
 */
export function shouldPlayVideo(isActive: boolean, autoplay: boolean): boolean {
  return Boolean(isActive && autoplay);
}

/**
 * Keeps the container aspect ratio stable when the video track's natural
 * aspect ratio matches the pre-resolved thumbnail ratio within rounding error.
 */
export function resolveStableAspectRatio(
  naturalAspectRatio: number | null | undefined,
  initialAspectRatio: number | null | undefined,
  fallbackRatio = 4 / 5,
): number {
  const hasInitial =
    typeof initialAspectRatio === "number" &&
    Number.isFinite(initialAspectRatio) &&
    initialAspectRatio > 0;
  const hasNatural =
    typeof naturalAspectRatio === "number" &&
    Number.isFinite(naturalAspectRatio) &&
    naturalAspectRatio > 0;

  if (hasInitial && hasNatural) {
    if (Math.abs(naturalAspectRatio - initialAspectRatio) <= ASPECT_RATIO_EPSILON) {
      return initialAspectRatio;
    }
    return naturalAspectRatio;
  }
  if (hasNatural) return naturalAspectRatio;
  if (hasInitial) return initialAspectRatio;
  return fallbackRatio;
}

export type MountedVideoReconcileInput = {
  currentMountedIds: ReadonlySet<string>;
  activeVideoId: string | null;
  visibleIds: ReadonlySet<string>;
  isPaneActive: boolean;
  isAppActive: boolean;
};

const MAX_MOUNTED_FEED_VIDEOS = 2;

/**
 * Keeps only the active video and at most one previously active video that is
 * still partially visible in the viewport mounted (paused) until it scrolls
 * fully offscreen, bounding concurrent ExoPlayer / MediaCodec instances to
 * MAX_MOUNTED_FEED_VIDEOS while preventing mid-viewport teardown jitter.
 */
export function reconcileMountedVideoIds({
  currentMountedIds,
  activeVideoId,
  visibleIds,
  isPaneActive,
  isAppActive,
}: MountedVideoReconcileInput): Set<string> {
  if (!isPaneActive || !isAppActive) {
    return new Set();
  }
  const maxPrevious = activeVideoId
    ? MAX_MOUNTED_FEED_VIDEOS - 1
    : MAX_MOUNTED_FEED_VIDEOS;
  const keptPrevious: string[] = [];
  const currentList = Array.from(currentMountedIds);
  for (let i = currentList.length - 1; i >= 0; i -= 1) {
    const id = currentList[i];
    if (id !== activeVideoId && visibleIds.has(id)) {
      keptPrevious.push(id);
      if (keptPrevious.length >= maxPrevious) break;
    }
  }
  const next = new Set<string>(keptPrevious.reverse());
  if (activeVideoId) {
    next.add(activeVideoId);
  }
  return next;
}

export function areStringSetsEqual(
  a: ReadonlySet<string>,
  b: ReadonlySet<string>,
): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

/**
 * Defers video mounting on profile reopen while FlatList is still at offset 0
 * waiting for `scrollToOffset(initialScrollOffset)` to jump to the saved row,
 * preventing a spurious mount + abort of the first post's VideoPlayer.
 */
export function shouldDeferVideoMountForScrollRestore(params: {
  singleAuthorId: string | null;
  initialScrollOffset: number;
  restoredAuthorId: string | null;
  itemCount: number;
}): boolean {
  return Boolean(
    params.singleAuthorId &&
      params.initialScrollOffset > 0 &&
      params.itemCount > 0 &&
      params.restoredAuthorId !== params.singleAuthorId,
  );
}

const PLAYABLE_VIDEO_URI_RE =
  /^(?:https?:\/\/|file:\/\/|content:\/\/|asset:\/\/|ph:\/\/|\/)[^\s]+$/i;

/**
 * Rejects empty, whitespace-containing, or unknown-scheme URIs before they
 * reach ExoPlayer / VideoCache on Android.
 */
export function isPlayableVideoUri(uri: string | null | undefined): boolean {
  if (typeof uri !== "string") return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  return PLAYABLE_VIDEO_URI_RE.test(trimmed);
}

/**
 * Bounds concurrent ExoPlayer / MediaCodec instances in Reels to at most two
 * (the active reel and the immediately following reel) while the screen and
 * app are active.
 */
export function shouldMountReelVideo(params: {
  index: number;
  activeIndex: number;
  isScreenActive: boolean;
}): boolean {
  if (!params.isScreenActive) return false;
  return params.index === params.activeIndex || params.index === params.activeIndex + 1;
}
