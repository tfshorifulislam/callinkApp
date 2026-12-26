export const INVERTED_NEAR_BOTTOM_THRESHOLD = 120;
export const INVERTED_LOAD_OLDER_THRESHOLD = 120;

export interface InvertedScrollMetrics {
  contentOffsetY: number;
  contentHeight: number;
  viewportHeight: number;
  updateNearBottom: boolean;
}

export interface InvertedScrollState {
  isNearBottom?: boolean;
  shouldLoadOlder: boolean;
}

/**
 * Computes near-bottom tracking and older-page pagination trigger for an
 * inverted chat FlatList where offset 0 is the newest message (bottom) and
 * scrolling upward increases contentOffsetY toward the oldest messages.
 */
export function computeInvertedScrollState(
  metrics: InvertedScrollMetrics
): InvertedScrollState {
  const { contentOffsetY, contentHeight, viewportHeight, updateNearBottom } =
    metrics;
  const shouldLoadOlder =
    contentOffsetY > 0 &&
    contentHeight > viewportHeight &&
    contentHeight - (contentOffsetY + viewportHeight) <
      INVERTED_LOAD_OLDER_THRESHOLD;

  if (!updateNearBottom) {
    return { shouldLoadOlder };
  }

  return {
    isNearBottom: contentOffsetY < INVERTED_NEAR_BOTTOM_THRESHOLD,
    shouldLoadOlder,
  };
}
