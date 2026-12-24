export const MAX_UPLOAD_IMAGE_WIDTH = 1440;

export type ImageResizeAction = {
  resize: {
    width: number;
  };
};

/**
 * Returns an ImageManipulator resize action capped at 1440px width when
 * `width` exceeds the cap, preserving aspect ratio and never upscaling.
 */
export function buildImageResizeActions(
  width?: number | null
): ImageResizeAction[] {
  if (
    typeof width === 'number' &&
    Number.isFinite(width) &&
    width > MAX_UPLOAD_IMAGE_WIDTH
  ) {
    return [{ resize: { width: MAX_UPLOAD_IMAGE_WIDTH } }];
  }
  return [];
}
