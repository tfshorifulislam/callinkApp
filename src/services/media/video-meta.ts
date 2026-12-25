import { createVideoPlayer, type VideoThumbnail } from "expo-video";
import { Platform } from "react-native";

export type VideoMetaEntry = {
  thumbnail: VideoThumbnail | null;
  durationSec: number | null;
  aspectRatio: number | null;
};

const MAX_VIDEO_META_CACHE_ENTRIES = 60;
const videoMetaCache = new Map<string, VideoMetaEntry>();
const inFlightMeta = new Map<string, Promise<VideoMetaEntry>>();
let videoMetaQueue: Promise<void> = Promise.resolve();

function setCachedVideoMeta(uri: string, entry: VideoMetaEntry): void {
  // Only cache when we actually have a thumbnail or duration so transient
  // network failures can retry later instead of sticking as blank cards.
  if (!entry.thumbnail && entry.durationSec === null) return;
  if (videoMetaCache.size >= MAX_VIDEO_META_CACHE_ENTRIES) {
    const oldestKey = videoMetaCache.keys().next().value;
    if (oldestKey !== undefined) videoMetaCache.delete(oldestKey);
  }
  videoMetaCache.set(uri, entry);
}

export function getCachedVideoMeta(uri: string): VideoMetaEntry | undefined {
  return videoMetaCache.get(uri);
}

async function generateFirstThumbnail(
  player: ReturnType<typeof createVideoPlayer>
): Promise<{ thumbnail: VideoThumbnail | null; aspectRatio: number | null }> {
  for (const timeSec of [0, 0.5]) {
    try {
      const thumbs = await player.generateThumbnailsAsync([timeSec], {
        maxWidth: 480,
      });
      const first = thumbs[0] ?? null;
      if (first) {
        const aspectRatio =
          first.width > 0 && first.height > 0 ? first.width / first.height : null;
        return { thumbnail: first, aspectRatio };
      }
    } catch {
      // Try next timestamp or fall through
    }
  }
  return { thumbnail: null, aspectRatio: null };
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
  const cached = videoMetaCache.get(uri);
  if (cached) return Promise.resolve(cached);

  const existing = inFlightMeta.get(uri);
  if (existing) return existing;

  const task = videoMetaQueue
    .then(async () => {
      const cachedInside = videoMetaCache.get(uri);
      if (cachedInside) return cachedInside;
      if (shouldRun && !shouldRun()) return EMPTY_VIDEO_META;
      const result = await run();
      setCachedVideoMeta(uri, result);
      return result;
    })
    .finally(() => {
      if (inFlightMeta.get(uri) === task) {
        inFlightMeta.delete(uri);
      }
    });

  inFlightMeta.set(uri, task);
  videoMetaQueue = task.then(
    () => undefined,
    () => undefined
  );
  return task;
}

/**
 * Extracts a thumbnail and aspect ratio immediately via MediaMetadataRetriever
 * without waiting for ExoPlayer to buffer to `readyToPlay`. Safe for remote
 * feed videos while another VideoPlayer is actively playing.
 */
export function extractVideoThumbnailSerialized(
  uri: string,
  shouldRun?: () => boolean
): Promise<VideoMetaEntry> {
  if (Platform.OS === "web" || !uri) {
    return Promise.resolve(EMPTY_VIDEO_META);
  }
  return enqueueVideoTask(uri, async () => {
    let player: ReturnType<typeof createVideoPlayer> | null = null;
    try {
      player = createVideoPlayer(uri);
      const { thumbnail, aspectRatio } = await generateFirstThumbnail(player);
      return { thumbnail, durationSec: null, aspectRatio };
    } catch {
      return EMPTY_VIDEO_META;
    } finally {
      try {
        player?.release();
      } catch {
        // Ignore native player teardown errors
      }
    }
  }, shouldRun);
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
