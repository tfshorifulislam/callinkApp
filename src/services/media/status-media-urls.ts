export type MediaErrorKind = "auth_expired" | "permanent" | "transient";

export type RefreshedStatusMedia = {
  id: string;
  imageUrl: string | null;
  videoUrl?: string | null;
  videoPreviewUrl?: string | null;
  audioUrl?: string | null;
};

const DEFAULT_EXPIRY_SKEW_SECONDS = 30;
const REFRESH_COOLDOWN_MS = 30_000;
const TRANSIENT_COOLDOWN_MS = 30_000;
const PERMANENT_COOLDOWN_MS = 5 * 60_000;
const MAX_TRANSIENT_RETRIES = 2;
const TRANSIENT_BACKOFF_MS = [2_000, 5_000] as const;
const MAX_TRACKED_ENTRIES = 300;

function decodeBase64UrlToUtf8(segment: string): string | null {
  if (!segment || !/^[A-Za-z0-9_-]+$/.test(segment)) {
    return null;
  }
  let base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4 !== 0) {
    base64 += "=";
  }
  try {
    if (typeof atob === "function") {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      if (typeof TextDecoder === "function") {
        return new TextDecoder().decode(bytes);
      }
      return binary;
    }
  } catch {
    return null;
  }
  return null;
}

export function isWorkerMediaUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const token = parsed.searchParams.get("token");
    if (!token) return false;
    return (
      parsed.pathname.includes("/qmeet/statuses/") ||
      parsed.hostname.endsWith(".workers.dev")
    );
  } catch {
    return false;
  }
}

export function decodeWorkerJwtPayload(
  rawUrl: string | null | undefined,
): Record<string, unknown> | null {
  if (!isWorkerMediaUrl(rawUrl)) return null;
  try {
    const parsed = new URL(rawUrl!.trim());
    const token = parsed.searchParams.get("token");
    if (!token) return null;
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      return null;
    }
    const json = decodeBase64UrlToUtf8(parts[1]);
    if (!json) return null;
    const payload = JSON.parse(json) as unknown;
    return payload && typeof payload === "object"
      ? (payload as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseWorkerJwtExp(
  rawUrl: string | null | undefined,
): number | null {
  const payload = decodeWorkerJwtPayload(rawUrl);
  if (!payload) return null;
  const exp = payload.exp;
  return typeof exp === "number" && Number.isFinite(exp) ? exp : null;
}

/**
 * Returns true if `rawUrl` is a Worker-signed media URL whose JWT is missing,
 * malformed, or expired (within `skewSeconds`). Local file URIs and non-Worker
 * URLs return false.
 */
export function isWorkerMediaUrlExpired(
  rawUrl: string | null | undefined,
  options?: { nowSeconds?: number; skewSeconds?: number },
): boolean {
  if (!isWorkerMediaUrl(rawUrl)) return false;
  const payload = decodeWorkerJwtPayload(rawUrl);
  if (!payload) return true;
  if (payload.purpose !== "media") return true;
  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp)) return true;
  const nowSeconds =
    typeof options?.nowSeconds === "number" &&
    Number.isFinite(options.nowSeconds)
      ? options.nowSeconds
      : Math.floor(Date.now() / 1000);
  const skewSeconds =
    typeof options?.skewSeconds === "number" &&
    Number.isFinite(options.skewSeconds)
      ? Math.max(0, options.skewSeconds)
      : DEFAULT_EXPIRY_SKEW_SECONDS;
  return exp <= nowSeconds + skewSeconds;
}

/**
 * Strips the ephemeral `?token=` query parameter from Worker media URLs so
 * disk caches (`expo-image`, `videoMetaCache`) and failure cooldowns remain
 * stable across token refreshes.
 */
export function stripMediaUrlToken(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== "string") return rawUrl;
  if (!isWorkerMediaUrl(rawUrl)) return rawUrl;
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.searchParams.delete("token");
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function extractErrorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === "string") return msg;
  }
  return String(error ?? "");
}

function extractErrorStatus(error: unknown): number | null {
  if (error && typeof error === "object" && "status" in error) {
    const s = (error as { status?: unknown }).status;
    if (typeof s === "number" && Number.isFinite(s)) return s;
  }
  const msg = extractErrorMessage(error);
  const codeMatch = msg.match(
    /(?:response code|http status|status|code)[:=\s]+(4\d\d|5\d\d)\b/i,
  );
  if (codeMatch) {
    return Number(codeMatch[1]);
  }
  const standaloneMatch = msg.match(/\b(400|401|403|404|410|416|500|502|503|504)\b/);
  return standaloneMatch ? Number(standaloneMatch[1]) : null;
}

export function classifyMediaError(error: unknown): MediaErrorKind {
  const status = extractErrorStatus(error);
  const msg = extractErrorMessage(error).toLowerCase();

  if (
    status === 401 ||
    status === 403 ||
    msg.includes("invalid-jwt") ||
    msg.includes("invalid or expired token") ||
    msg.includes("token expired") ||
    msg.includes("missing token") ||
    msg.includes("token key mismatch") ||
    msg.includes("unauthorized") ||
    msg.includes("forbidden")
  ) {
    return "auth_expired";
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 410 ||
    msg.includes("object not found") ||
    msg.includes("unrecognizedinputformatexception") ||
    msg.includes("file not found") ||
    msg.includes("malformed")
  ) {
    return "permanent";
  }

  if (
    (status !== null && status >= 500) ||
    msg.includes("timeout") ||
    msg.includes("network") ||
    msg.includes("unknownhostexception") ||
    msg.includes("connectexception") ||
    msg.includes("sockettimeoutexception") ||
    msg.includes("connection reset") ||
    msg.includes("failed to connect") ||
    msg.includes("upstream fetch failed")
  ) {
    return "transient";
  }

  return "transient";
}

export function getTransientRetryDelayMs(attemptIndex: number): number {
  const idx = Math.min(
    Math.max(0, attemptIndex),
    TRANSIENT_BACKOFF_MS.length - 1,
  );
  return TRANSIENT_BACKOFF_MS[idx];
}

type FailureEntry = {
  kind: MediaErrorKind;
  attempts: number;
  blockedUntil: number;
};

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (!map.has(key) && map.size >= MAX_TRACKED_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

const exactUriFailures = new Map<string, FailureEntry>();
const canonicalFailures = new Map<string, FailureEntry>();
const refreshCooldowns = new Map<string, number>();
const inFlightRefreshes = new Map<
  string,
  Promise<RefreshedStatusMedia | null>
>();
const refreshListeners = new Set<(item: RefreshedStatusMedia) => void>();
const sessionPinnedRemoteUris = new Map<string, string>();

export function canAttemptMediaLoad(
  rawUrl: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  if (isWorkerMediaUrlExpired(rawUrl, { nowSeconds: Math.floor(nowMs / 1000) })) {
    return false;
  }
  const exact = exactUriFailures.get(rawUrl);
  if (exact && exact.blockedUntil > nowMs) {
    return false;
  }
  const canonical = stripMediaUrlToken(rawUrl);
  const canon = canonicalFailures.get(canonical);
  if (canon && canon.blockedUntil > nowMs) {
    return false;
  }
  return true;
}

/**
 * Records a media load failure and returns whether a controlled retry is
 * permitted (only for transient errors within `MAX_TRANSIENT_RETRIES`).
 * Auth/JWT and permanent errors immediately block the failing URI with zero
 * automatic retries.
 */
export function recordMediaLoadFailure(
  rawUrl: string | null | undefined,
  error: unknown,
  nowMs: number = Date.now(),
): {
  kind: MediaErrorKind;
  shouldRetry: boolean;
  retryDelayMs: number | null;
} {
  if (!rawUrl) {
    return { kind: "permanent", shouldRetry: false, retryDelayMs: null };
  }

  const kind = isWorkerMediaUrlExpired(rawUrl, {
    nowSeconds: Math.floor(nowMs / 1000),
  })
    ? "auth_expired"
    : classifyMediaError(error);
  const canonical = stripMediaUrlToken(rawUrl);

  if (kind === "auth_expired") {
    // Block this exact expired/invalid-token URI permanently (until a fresh token
    // replaces it), without blocking future refreshed URLs for the same object.
    setBoundedMap(exactUriFailures, rawUrl, {
      kind,
      attempts: 1,
      blockedUntil: Number.POSITIVE_INFINITY,
    });
    return { kind, shouldRetry: false, retryDelayMs: null };
  }

  if (kind === "permanent") {
    setBoundedMap(canonicalFailures, canonical, {
      kind,
      attempts: 1,
      blockedUntil: nowMs + PERMANENT_COOLDOWN_MS,
    });
    return { kind, shouldRetry: false, retryDelayMs: null };
  }

  const prev = exactUriFailures.get(rawUrl);
  const attempts = (prev?.kind === "transient" ? prev.attempts : 0) + 1;
  if (attempts <= MAX_TRANSIENT_RETRIES) {
    const retryDelayMs = getTransientRetryDelayMs(attempts - 1);
    setBoundedMap(exactUriFailures, rawUrl, {
      kind,
      attempts,
      blockedUntil: 0,
    });
    return { kind, shouldRetry: true, retryDelayMs };
  }

  setBoundedMap(canonicalFailures, canonical, {
    kind,
    attempts,
    blockedUntil: nowMs + TRANSIENT_COOLDOWN_MS,
  });
  return { kind, shouldRetry: false, retryDelayMs: null };
}

export function clearMediaLoadFailure(rawUrl: string | null | undefined): void {
  if (!rawUrl) return;
  exactUriFailures.delete(rawUrl);
  canonicalFailures.delete(stripMediaUrlToken(rawUrl));
}

export function subscribeStatusMediaRefreshed(
  listener: (item: RefreshedStatusMedia) => void,
): () => void {
  refreshListeners.add(listener);
  return () => {
    refreshListeners.delete(listener);
  };
}

/**
 * Single-flight, cooldown-guarded refresh for Status media URLs whose Worker
 * JWT has expired or returned 401. Never triggers rapid loops.
 */
export function requestStatusMediaRefresh<T extends RefreshedStatusMedia>(
  statusId: string | null | undefined,
  fetcher: (id: string) => Promise<T>,
  nowMs: number = Date.now(),
): Promise<T | null> {
  if (!statusId) return Promise.resolve(null);

  const existing = inFlightRefreshes.get(statusId);
  if (existing) return existing as Promise<T | null>;

  const lastAttempt = refreshCooldowns.get(statusId);
  if (lastAttempt !== undefined && nowMs - lastAttempt < REFRESH_COOLDOWN_MS) {
    return Promise.resolve(null);
  }

  setBoundedMap(refreshCooldowns, statusId, nowMs);

  const task = fetcher(statusId)
    .then((item) => {
      if (!item || !item.id) return null;
      for (const listener of refreshListeners) {
        try {
          listener(item);
        } catch {
          // Listener isolation
        }
      }
      return item;
    })
    .catch(() => null)
    .finally(() => {
      if (inFlightRefreshes.get(statusId) === task) {
        inFlightRefreshes.delete(statusId);
      }
    });

  inFlightRefreshes.set(statusId, task);
  return task;
}

export type MediaDiagRequestType =
  | "GET"
  | "GET+Range"
  | "MetadataRetriever"
  | "HEAD";

export type MediaDiagEntry = {
  component: string;
  mediaKey: string;
  requestType: MediaDiagRequestType;
  reason: string;
  statusId?: string;
  timestampMs: number;
};

/**
 * Extracts a safe, token-free media object key for diagnostic logging.
 * Never logs JWT query parameters.
 */
export function extractDiagnosticMediaKey(
  rawUrl: string | null | undefined,
): string {
  if (!rawUrl || typeof rawUrl !== "string") return "(none)";
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, 80);
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.pathname.replace(/^\/+/, "") || "/";
  } catch {
    return trimmed.split(/[?#]/)[0] ?? trimmed;
  }
}

/**
 * Temporary diagnostic logger identifying which component initiated a media
 * load, the object key, request type, and trigger reason. Never logs tokens.
 */
export function logMediaRequestDiag(input: {
  component: string;
  url: string | null | undefined;
  requestType: MediaDiagRequestType;
  reason: string;
  statusId?: string;
  instanceId?: string;
  playbackState?: string;
}): void {
  const isDev =
    typeof globalThis !== "undefined" &&
    (globalThis as { __DEV__?: boolean }).__DEV__ === true;
  if (!isDev) return;
  const mediaKey = extractDiagnosticMediaKey(input.url);
  console.log(
    `[MediaDiag] component=${input.component} key=${mediaKey} type=${input.requestType} reason=${input.reason}${input.statusId ? ` statusId=${input.statusId}` : ""}${input.instanceId ? ` instanceId=${input.instanceId}` : ""}${input.playbackState ? ` playbackState=${input.playbackState}` : ""} ts=${Date.now()}`,
  );
}

/**
 * Resolves a session-wide stable remote Worker URI for the same canonical
 * object key (`stripMediaUrlToken`) while the first valid token remains healthy.
 * Prevents rotated `?token=` values across component remounts, tabs, or viewer
 * switches from missing ExpoVideoCache / expo-image disk caches.
 */
export function resolveSessionStableMediaUri(
  incomingUri: string | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!incomingUri || typeof incomingUri !== "string") return null;
  if (!/^https?:\/\//i.test(incomingUri)) {
    return incomingUri;
  }
  const canonical = stripMediaUrlToken(incomingUri);
  const pinned = sessionPinnedRemoteUris.get(canonical);
  if (pinned && canAttemptMediaLoad(pinned, nowMs)) {
    return pinned;
  }
  if (canAttemptMediaLoad(incomingUri, nowMs)) {
    setBoundedMap(sessionPinnedRemoteUris, canonical, incomingUri);
    return incomingUri;
  }
  if (pinned && !canAttemptMediaLoad(pinned, nowMs)) {
    sessionPinnedRemoteUris.delete(canonical);
  }
  return incomingUri;
}

/**
 * Chooses whether to keep an already-active valid Worker URI when only the
 * `?token=` query param rotated (e.g. cache -> network feed update), preventing
 * redundant `replaceAsync` network downloads for the exact same object.
 */
export function resolveStableRemoteMediaUri(
  currentPinnedUri: string | null,
  incomingUri: string | null,
  nowMs: number = Date.now(),
): string | null {
  if (!incomingUri) return null;
  if (!currentPinnedUri) return incomingUri;
  if (currentPinnedUri === incomingUri) return currentPinnedUri;

  const isCurrentHttp = /^https?:\/\//i.test(currentPinnedUri);
  const isIncomingHttp = /^https?:\/\//i.test(incomingUri);
  // Always upgrade immediately from remote HTTP(S) to a local file URI.
  if (isCurrentHttp && !isIncomingHttp) {
    return incomingUri;
  }

  if (
    isCurrentHttp &&
    isIncomingHttp &&
    stripMediaUrlToken(currentPinnedUri) === stripMediaUrlToken(incomingUri) &&
    canAttemptMediaLoad(currentPinnedUri, nowMs)
  ) {
    return currentPinnedUri;
  }

  return incomingUri;
}

/**
 * Keeps an already-mounted video player's valid URI pinned for the lifetime of
 * that mounted instance, even if a local `file://` cache URI resolves later.
 * Prevents mid-playback `replaceAsync` / `sourceChange` resets on mounted players.
 */
export function resolveMountedPlayerUri(
  currentPinnedUri: string | null,
  incomingUri: string | null,
  nowMs: number = Date.now(),
): string | null {
  if (!incomingUri) return null;
  if (!currentPinnedUri) return incomingUri;
  if (currentPinnedUri === incomingUri) return currentPinnedUri;

  const currentCanonical = stripMediaUrlToken(currentPinnedUri);
  const incomingCanonical = stripMediaUrlToken(incomingUri);
  const isSameObject =
    currentCanonical === incomingCanonical ||
    !/^https?:\/\//i.test(incomingUri);

  if (isSameObject && canAttemptMediaLoad(currentPinnedUri, nowMs)) {
    return currentPinnedUri;
  }

  return incomingUri;
}

/** Local cache key for a video status post's compressed WebP thumbnail. */
export function statusVideoThumbKey(statusId: string): string {
  return `status-video-thumb:${statusId}`;
}

export function resetStatusMediaUrlStateForTests(): void {
  exactUriFailures.clear();
  canonicalFailures.clear();
  refreshCooldowns.clear();
  inFlightRefreshes.clear();
  refreshListeners.clear();
  sessionPinnedRemoteUris.clear();
}
