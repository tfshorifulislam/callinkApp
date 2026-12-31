export const FEED_VIDEO_SETTLE_MS = 100;
export const FEED_VIDEO_SETTLE_MAX_TRAVEL_DP = 12;
export const FEED_VIDEO_MIN_VISIBLE_RATIO = 0.5;
const FEED_VIDEO_TOP_ANCHOR_DP = 100;

export interface FeedVideoRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function isRectViewableEnough(
  rect: FeedVideoRect,
  windowWidth: number,
  windowHeight: number,
): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (rect.x + rect.width <= 0 || rect.x >= windowWidth) return false;
  const visibleTop = Math.max(0, rect.y);
  const visibleBottom = Math.min(windowHeight, rect.y + rect.height);
  const visibleHeight = Math.max(0, visibleBottom - visibleTop);
  return visibleHeight / rect.height >= FEED_VIDEO_MIN_VISIBLE_RATIO;
}

/**
 * Chooses at most one active feed video. When several video cards are visible,
 * prefers the topmost one below the upper viewport anchor, otherwise the one
 * closest to the upper third of the screen.
 */
export function selectActiveFeedVideo(
  entries: { id: string; rect: FeedVideoRect }[],
  windowWidth: number,
  windowHeight: number,
): string | null {
  const viewable = entries.filter(({ rect }) =>
    isRectViewableEnough(rect, windowWidth, windowHeight),
  );
  if (viewable.length === 0) return null;
  if (viewable.length === 1) return viewable[0].id;

  let bestId: string | null = null;
  let bestCenterY = Infinity;
  for (const { id, rect } of viewable) {
    if (rect.y >= FEED_VIDEO_TOP_ANCHOR_DP) {
      const centerY = rect.y + rect.height / 2;
      if (centerY < bestCenterY) {
        bestCenterY = centerY;
        bestId = id;
      }
    }
  }
  if (bestId !== null) return bestId;

  const targetY = windowHeight * 0.35;
  let closestDistance = Infinity;
  for (const { id, rect } of viewable) {
    const distance = Math.abs(rect.y + rect.height / 2 - targetY);
    if (distance < closestDistance) {
      closestDistance = distance;
      bestId = id;
    }
  }
  return bestId;
}

export function hasSettledFeedVideoRect(
  previous: FeedVideoRect | null,
  next: FeedVideoRect,
): boolean {
  if (!previous) return false;
  const travel =
    Math.abs(next.x - previous.x) + Math.abs(next.y - previous.y);
  return travel <= FEED_VIDEO_SETTLE_MAX_TRAVEL_DP;
}
