/**
 * Snaps `width / aspectRatio` to the nearest physical pixel so dynamic media
 * containers in scrolling feeds do not land on fractional pixel heights.
 */
export function snapMediaHeightToPixel(
  width: number,
  aspectRatio: number,
  roundToNearestPixel: (size: number) => number,
): number | undefined {
  if (!Number.isFinite(width) || width <= 0) return undefined;
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return undefined;
  const rounded = roundToNearestPixel(width / aspectRatio);
  return Number.isFinite(rounded) && rounded > 0 ? rounded : undefined;
}

export function buildMediaBoxSizingStyle(
  width: number,
  aspectRatio: number,
  roundToNearestPixel: (size: number) => number,
): { height: number } | { aspectRatio: number } {
  const height = snapMediaHeightToPixel(width, aspectRatio, roundToNearestPixel);
  return height !== undefined ? { height } : { aspectRatio };
}
