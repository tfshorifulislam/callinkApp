const MAX_VIDEO_POSITION_ENTRIES = 250;
const MIN_PERSIST_SECONDS = 0.1;
const END_OF_VIDEO_EPSILON_SECONDS = 0.25;

const positionCache = new Map<string, number>();

function normalizeUriKey(uri: string): string {
  return uri.replace(/([?&])token=[^&]*&?/i, "$1").replace(/[?&]$/, "");
}

export function resolveVideoPositionKey(
  videoId?: string | null,
  uri?: string | null,
): string | null {
  const cleanId = videoId?.trim();
  if (cleanId) return `id:${cleanId}`;
  const cleanUri = uri?.trim();
  if (!cleanUri) return null;
  return `uri:${normalizeUriKey(cleanUri)}`;
}

export function getSavedVideoPosition(key: string | null): number {
  if (!key) return 0;
  const value = positionCache.get(key);
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  // Refresh LRU order on read.
  positionCache.delete(key);
  positionCache.set(key, value);
  return value;
}

export function saveVideoPosition(
  key: string | null,
  seconds: number,
  duration?: number,
): void {
  if (!key || !Number.isFinite(seconds) || seconds < 0) return;

  if (
    typeof duration === "number" &&
    Number.isFinite(duration) &&
    duration > 0 &&
    seconds >= duration - END_OF_VIDEO_EPSILON_SECONDS
  ) {
    positionCache.delete(key);
    return;
  }

  if (seconds < MIN_PERSIST_SECONDS) {
    positionCache.delete(key);
    return;
  }

  positionCache.delete(key);
  positionCache.set(key, seconds);

  if (positionCache.size > MAX_VIDEO_POSITION_ENTRIES) {
    const oldestKey = positionCache.keys().next().value;
    if (oldestKey !== undefined) {
      positionCache.delete(oldestKey);
    }
  }
}

export function clearSavedVideoPosition(key: string | null): void {
  if (!key) return;
  positionCache.delete(key);
}

export function clearAllSavedVideoPositions(): void {
  positionCache.clear();
}

export function getSavedVideoPositionCount(): number {
  return positionCache.size;
}
