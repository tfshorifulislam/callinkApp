export const TARGET_PREVIEW_MIN_BYTES = 10 * 1024;
export const TARGET_PREVIEW_MAX_BYTES = 20 * 1024;
export const MAX_PREVIEW_BYTES = 250 * 1024;

export const ORIGINAL_QUALITY_STEPS = [0.78, 0.62, 0.48, 0.35] as const;

export const RESIZE_COMPRESSION_PASSES = [
  { scale: 0.75, qualities: [0.72, 0.56, 0.42] },
  { scale: 0.55, qualities: [0.7, 0.54, 0.38] },
  { scale: 0.4, qualities: [0.68, 0.5, 0.34] },
  { scale: 0.3, qualities: [0.64, 0.46, 0.3] },
] as const;

export type EncodedThumbnailCandidate = {
  uri: string;
  width: number;
  height: number;
  aspectRatio: number | null;
  sizeBytes: number;
};

/**
 * Runs adaptive WebP compression starting at the video frame's original
 * dimensions and resizing proportionally only when quality steps alone cannot
 * bring the output within the 10–20 KB target (while enforcing a 250 KB cap).
 */
export async function compressThumbnailAdaptively(params: {
  originalWidth: number;
  originalHeight: number;
  encode: (
    targetWidth: number | null,
    quality: number,
  ) => Promise<EncodedThumbnailCandidate | null>;
  deleteFile: (uri: string) => void;
}): Promise<EncodedThumbnailCandidate | null> {
  const { originalWidth, encode, deleteFile } = params;
  let best: EncodedThumbnailCandidate | null = null;

  const consider = (
    candidate: EncodedThumbnailCandidate | null,
  ): "done" | "continue" => {
    if (!candidate || !candidate.uri) return "continue";
    if (candidate.sizeBytes <= 0 || candidate.sizeBytes > MAX_PREVIEW_BYTES) {
      deleteFile(candidate.uri);
      return "continue";
    }
    if (!best || candidate.sizeBytes < best.sizeBytes) {
      if (best && best.uri !== candidate.uri) {
        deleteFile(best.uri);
      }
      best = candidate;
    } else if (candidate.uri !== best.uri) {
      deleteFile(candidate.uri);
    }
    return candidate.sizeBytes <= TARGET_PREVIEW_MAX_BYTES ? "done" : "continue";
  };

  // Pass 0: Preserve original dimensions and step down WebP quality only as needed.
  for (const quality of ORIGINAL_QUALITY_STEPS) {
    const candidate = await encode(null, quality);
    if (consider(candidate) === "done") {
      return best;
    }
  }

  // Pass 1+: Resize proportionally (width-only to preserve exact aspect ratio)
  // only when original dimensions exceeded 20 KB across all quality steps.
  if (originalWidth > 1) {
    let lastWidth = originalWidth;
    for (const pass of RESIZE_COMPRESSION_PASSES) {
      const targetWidth = Math.max(1, Math.round(originalWidth * pass.scale));
      if (targetWidth >= lastWidth) continue;
      lastWidth = targetWidth;

      for (const quality of pass.qualities) {
        const candidate = await encode(targetWidth, quality);
        if (consider(candidate) === "done") {
          return best;
        }
      }
    }
  }

  return best;
}
