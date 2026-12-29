import { File } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { createVideoPlayer, type VideoThumbnail } from "expo-video";
import { Platform } from "react-native";

import {
  canAttemptMediaLoad,
  classifyMediaError,
  clearMediaLoadFailure,
  recordMediaLoadFailure,
  stripMediaUrlToken,
} from "@/services/media/status-media-urls";
import {
  compressThumbnailAdaptively,
  MAX_PREVIEW_BYTES,
  type EncodedThumbnailCandidate,
} from "@/services/media/thumbnail-compression";

export type VideoMetaEntry = {
  thumbnail: VideoThumbnail | null;
  thumbnailUri?: string | null;
  durationSec: number | null;
  aspectRatio: number | null;
};

export type SavedVideoThumbnail = {
  uri: string;
  width: number;
  height: number;
  aspectRatio: number | null;
  sizeBytes?: number;
};

const MAX_VIDEO_META_CACHE_ENTRIES = 60;
const videoMetaCache = new Map<string, VideoMetaEntry>();
const inFlightMeta = new Map<string, Promise<VideoMetaEntry>>();
let videoMetaQueue: Promise<void> = Promise.resolve();

function releaseThumbnailSafely(
  thumbnail: VideoThumbnail | null | undefined,
  excludeKey?: string
): void {
  if (!thumbnail) return;
  for (const [k, entry] of videoMetaCache.entries()) {
    if (k !== excludeKey && entry.thumbnail === thumbnail) {
      return;
    }
  }
  try {
    thumbnail.release();
  } catch {
    // Ignore native cleanup if already released
  }
}

function setCachedVideoMeta(uri: string, entry: VideoMetaEntry): void {
  // Only cache when we actually have a thumbnail or duration so transient
  // network failures can retry later instead of sticking blank.
  if (!entry.thumbnail && !entry.thumbnailUri && entry.durationSec === null) return;
  const key = stripMediaUrlToken(uri);
  const existing = videoMetaCache.get(key);
  if (existing) {
    if (existing.thumbnail && existing.thumbnail !== entry.thumbnail) {
      releaseThumbnailSafely(existing.thumbnail, key);
    }
    videoMetaCache.delete(key);
  } else if (videoMetaCache.size >= MAX_VIDEO_META_CACHE_ENTRIES) {
    const oldestKey = videoMetaCache.keys().next().value;
    if (oldestKey !== undefined) {
      const evicted = videoMetaCache.get(oldestKey);
      videoMetaCache.delete(oldestKey);
      if (evicted?.thumbnail && evicted.thumbnail !== entry.thumbnail) {
        releaseThumbnailSafely(evicted.thumbnail, oldestKey);
      }
    }
  }
  videoMetaCache.set(key, entry);
}

/**
 * Associates a locally persisted thumbnail WebP URI with a video URL or key
 * in the in-memory metadata cache so feeds and viewers reuse it instantly.
 */
export function setCachedVideoThumbnailMeta(
  uri: string,
  meta: { thumbnailUri: string; aspectRatio?: number | null }
): void {
  if (!uri || !meta.thumbnailUri) return;
  const key = stripMediaUrlToken(uri);
  const existing = videoMetaCache.get(key);
  setCachedVideoMeta(uri, {
    thumbnail: existing?.thumbnail ?? null,
    thumbnailUri: meta.thumbnailUri,
    durationSec: existing?.durationSec ?? null,
    aspectRatio: meta.aspectRatio ?? existing?.aspectRatio ?? null,
  });
}

export function getCachedVideoMeta(uri: string): VideoMetaEntry | undefined {
  const key = stripMediaUrlToken(uri);
  const entry = videoMetaCache.get(key);
  if (entry) {
    // Refresh LRU order on read so actively viewed items are not evicted first.
    videoMetaCache.delete(key);
    videoMetaCache.set(key, entry);
  }
  return entry;
}

/**
 * Drops all cached video metadata entries on logout/account switch without
 * force-releasing `VideoThumbnail` SharedRefs that may still be rendered by
 * unmounting components during the sign-out frame.
 */
export function clearVideoMetaCache(): void {
  videoMetaCache.clear();
  inFlightMeta.clear();
}

export function deleteTempThumbnailFile(uri: string | null | undefined): void {
  if (!uri || Platform.OS === "web" || /^https?:\/\//i.test(uri)) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Best-effort cleanup only.
  }
}

/**
 * Compresses an already-captured `VideoThumbnail` (from an existing local
 * `VideoPlayer` instance) into a small local WebP preview targeting 10-20 KB —
 * preserving original dimensions/aspect ratio whenever possible and resizing
 * proportionally only when necessary, with a 250 KB hard limit.
 */
export async function compressAndSaveVideoThumbnail(
  thumbnail: VideoThumbnail
): Promise<SavedVideoThumbnail | null> {
  if (Platform.OS === "web" || !thumbnail) return null;
  const renderedCache = new Map<
    number | "orig",
    {
      context: ReturnType<typeof ImageManipulator.manipulate>;
      rendered: Awaited<
        ReturnType<ReturnType<typeof ImageManipulator.manipulate>["renderAsync"]>
      >;
    }
  >();

  try {
    const getRendered = async (targetWidth: number | null) => {
      const key = targetWidth ?? "orig";
      const existing = renderedCache.get(key);
      if (existing) return existing.rendered;
      const context = ImageManipulator.manipulate(thumbnail);
      if (targetWidth !== null && targetWidth > 0) {
        context.resize({ width: targetWidth });
      }
      const rendered = await context.renderAsync();
      renderedCache.set(key, { context, rendered });
      return rendered;
    };

    const result = await compressThumbnailAdaptively({
      originalWidth: thumbnail.width,
      originalHeight: thumbnail.height,
      deleteFile: deleteTempThumbnailFile,
      encode: async (
        targetWidth,
        compress
      ): Promise<EncodedThumbnailCandidate | null> => {
        const rendered = await getRendered(targetWidth);
        const saved = await rendered.saveAsync({
          compress,
          format: SaveFormat.WEBP,
        });
        if (!saved?.uri) return null;
        let sizeBytes = 0;
        let fileExists = false;
        try {
          const savedFile = new File(saved.uri);
          fileExists = savedFile.exists;
          sizeBytes = fileExists ? savedFile.size || 0 : 0;
        } catch {
          fileExists = false;
          sizeBytes = 0;
        }
        if (!fileExists || sizeBytes <= 0 || sizeBytes > MAX_PREVIEW_BYTES) {
          deleteTempThumbnailFile(saved.uri);
          return null;
        }
        const aspectRatio =
          saved.width > 0 && saved.height > 0
            ? saved.width / saved.height
            : thumbnail.width > 0 && thumbnail.height > 0
              ? thumbnail.width / thumbnail.height
              : null;
        return {
          uri: saved.uri,
          width: saved.width,
          height: saved.height,
          aspectRatio,
          sizeBytes,
        };
      },
    });

    if (!result) {
      console.warn(
        "[video-meta] WebP thumbnail compression produced no valid file <= 250 KB"
      );
    }
    return result;
  } catch (err) {
    console.warn("[video-meta] WebP thumbnail compression failed:", err);
    return null;
  } finally {
    for (const entry of renderedCache.values()) {
      try {
        entry.rendered.release();
      } catch {
        // Ignore native cleanup
      }
      try {
        entry.context.release();
      } catch {
        // Ignore native cleanup
      }
    }
    renderedCache.clear();
  }
}

async function generateFirstThumbnail(
  player: ReturnType<typeof createVideoPlayer>
): Promise<{
  thumbnail: VideoThumbnail | null;
  aspectRatio: number | null;
  lastError: unknown;
}> {
  let lastError: unknown = null;
  for (const timeSec of [0, 0.5]) {
    try {
      const thumbs = await player.generateThumbnailsAsync([timeSec], {
        maxWidth: 480,
      });
      const first = thumbs[0] ?? null;
      if (first) {
        const aspectRatio =
          first.width > 0 && first.height > 0 ? first.width / first.height : null;
        return { thumbnail: first, aspectRatio, lastError: null };
      }
    } catch (err) {
      lastError = err;
      const kind = classifyMediaError(err);
      if (kind === "auth_expired" || kind === "permanent") {
        break;
      }
    }
  }
  return { thumbnail: null, aspectRatio: null, lastError };
}

const EMPTY_VIDEO_META: VideoMetaEntry = {
  thumbnail: null,
  durationSec: null,
  aspectRatio: null,
};

function enqueueVideoTask(
  uri: string,
  run: () => Promise<VideoMetaEntry>,
  shouldRun?: () => boolean
): Promise<VideoMetaEntry> {
  const key = stripMediaUrlToken(uri);
  const cached = videoMetaCache.get(key);
  if (cached) return Promise.resolve(cached);

  if (!canAttemptMediaLoad(uri)) {
    return Promise.resolve(EMPTY_VIDEO_META);
  }

  const existing = inFlightMeta.get(key);
  if (existing) return existing;

  const task = videoMetaQueue
    .then(async () => {
      const cachedInside = videoMetaCache.get(key);
      if (cachedInside) return cachedInside;
      if (shouldRun && !shouldRun()) return EMPTY_VIDEO_META;
      if (!canAttemptMediaLoad(uri)) return EMPTY_VIDEO_META;
      const result = await run();
      setCachedVideoMeta(uri, result);
      return result;
    })
    .finally(() => {
      if (inFlightMeta.get(key) === task) {
        inFlightMeta.delete(key);
      }
    });

  inFlightMeta.set(key, task);
  videoMetaQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

/**
 * Extracts a thumbnail and aspect ratio from a LOCAL cached video file only.
 * Never creates a throwaway ExoPlayer or MediaMetadataRetriever HTTP request
 * for remote `http(s)` URLs, protecting the Cloudflare Worker CDN cache and
 * avoiding canceled or competing Range requests.
 */
export function extractVideoThumbnailSerialized(
  uri: string,
  shouldRun?: () => boolean
): Promise<VideoMetaEntry> {
  if (
    Platform.OS === "web" ||
    !uri ||
    /^https?:\/\//i.test(uri) ||
    !canAttemptMediaLoad(uri)
  ) {
    return Promise.resolve(EMPTY_VIDEO_META);
  }
  return enqueueVideoTask(
    uri,
    async () => {
      let player: ReturnType<typeof createVideoPlayer> | null = null;
      try {
        player = createVideoPlayer(uri);
        const { thumbnail, aspectRatio, lastError } =
          await generateFirstThumbnail(player);
        if (thumbnail) {
          clearMediaLoadFailure(uri);
        } else {
          recordMediaLoadFailure(uri, lastError ?? "thumbnail unavailable");
        }
        return { thumbnail, durationSec: null, aspectRatio };
      } catch (err) {
        recordMediaLoadFailure(uri, err);
        return EMPTY_VIDEO_META;
      } finally {
        try {
          player?.release();
        } catch {
          // Ignore native player teardown errors
        }
      }
    },
    shouldRun
  );
}

/**
 * Extracts a single frame thumbnail, duration, and aspect ratio for a local
 * video URI using a serialized queue (concurrency = 1) and a bounded cache.
 */
export function extractVideoMetaSerialized(uri: string): Promise<VideoMetaEntry> {
  if (Platform.OS === "web" || !uri) {
    return Promise.resolve({ thumbnail: null, durationSec: null, aspectRatio: null });
  }
  return enqueueVideoTask(
    uri,
    () =>
      new Promise<VideoMetaEntry>((resolve) => {
        let player: ReturnType<typeof createVideoPlayer> | null = null;
        let released = false;
        let extracting = false;
        let settled = false;

        const releasePlayer = () => {
          if (player && !released) {
            released = true;
            try {
              player.release();
            } catch {
              // Ignore native player teardown errors
            }
          }
        };

        const finish = (result: VideoMetaEntry) => {
          if (settled) return;
          settled = true;
          resolve(result);
        };

        try {
          player = createVideoPlayer(uri);
          const currentPlayer = player;
          let timeoutId: ReturnType<typeof setTimeout> | null = null;
          let sub: { remove: () => void } | null = null;

          const extractMeta = async () => {
            if (extracting) return;
            extracting = true;
            const durationSec =
              Number.isFinite(currentPlayer.duration) && currentPlayer.duration > 0
                ? currentPlayer.duration
                : null;
            try {
              const { thumbnail, aspectRatio } =
                await generateFirstThumbnail(currentPlayer);
              finish({ thumbnail, durationSec, aspectRatio });
            } finally {
              releasePlayer();
            }
          };

          timeoutId = setTimeout(() => {
            if (extracting) return;
            try {
              sub?.remove();
            } catch {
              // Ignore
            }
            releasePlayer();
            finish({ thumbnail: null, durationSec: null, aspectRatio: null });
          }, 4500);

          sub = currentPlayer.addListener("statusChange", ({ status }) => {
            if (status === "readyToPlay") {
              if (timeoutId) clearTimeout(timeoutId);
              try {
                sub?.remove();
              } catch {
                // Ignore
              }
              void extractMeta();
            } else if (status === "error") {
              if (timeoutId) clearTimeout(timeoutId);
              try {
                sub?.remove();
              } catch {
                // Ignore
              }
              releasePlayer();
              finish({ thumbnail: null, durationSec: null, aspectRatio: null });
            }
          });

          if (currentPlayer.status === "readyToPlay") {
            if (timeoutId) clearTimeout(timeoutId);
            try {
              sub.remove();
            } catch {
              // Ignore
            }
            void extractMeta();
          }
        } catch {
          releasePlayer();
          finish({ thumbnail: null, durationSec: null, aspectRatio: null });
        }
      })
  );
}
