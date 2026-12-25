export type MediaBoxDimensions = {
  width: number;
  height: number;
};

/**
 * Computes the largest box with `mediaAspectRatio` (width / height) that fits
 * inside `(containerWidth, containerHeight)` without cropping or stretching.
 * Returns `null` when container dimensions are not yet valid, or full container
 * dimensions when `mediaAspectRatio` is not yet known.
 */
export function computeContainMediaBox(
  containerWidth: number,
  containerHeight: number,
  mediaAspectRatio: number | null | undefined,
): MediaBoxDimensions | null {
  if (
    !Number.isFinite(containerWidth) ||
    !Number.isFinite(containerHeight) ||
    containerWidth <= 0 ||
    containerHeight <= 0
  ) {
    return null;
  }

  if (
    !mediaAspectRatio ||
    !Number.isFinite(mediaAspectRatio) ||
    mediaAspectRatio <= 0
  ) {
    return {
      width: containerWidth,
      height: containerHeight,
    };
  }

  const containerAspectRatio = containerWidth / containerHeight;
  if (mediaAspectRatio > containerAspectRatio) {
    return {
      width: containerWidth,
      height: containerWidth / mediaAspectRatio,
    };
  }

  return {
    width: containerHeight * mediaAspectRatio,
    height: containerHeight,
  };
}
