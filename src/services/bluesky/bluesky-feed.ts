import type { StatusItem } from "@/types/chat";

export const BLUESKY_GET_FEED_ENDPOINT =
  "https://public.api.bsky.app/xrpc/app.bsky.feed.getFeed";
export const BLUESKY_WHATS_HOT_FEED_URI =
  "at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot";
export const BLUESKY_DEFAULT_PAGE_LIMIT = 20;
const BLUESKY_MAX_BACKOFF_MS = 60_000;
const BLUESKY_BASE_BACKOFF_MS = 1_500;
const BLUESKY_INLINE_RETRY_MAX_MS = 2_000;
const BLUESKY_READ_ONLY_EXPIRES_AT = "9999-12-31T23:59:59.999Z";

export function isBlueskyFeedEnabled(): boolean {
  return process.env.EXPO_PUBLIC_BLUESKY_FEED_ENABLED !== "false";
}

export type BlueskyImageView = {
  thumb?: string;
  fullsize?: string;
  alt?: string;
  aspectRatio?: { width?: number; height?: number };
};

export type BlueskyEmbedView = {
  $type?: string;
  images?: BlueskyImageView[];
  playlist?: string;
  thumbnail?: string;
  aspectRatio?: { width?: number; height?: number };
  media?: BlueskyEmbedView;
};

export type BlueskyFeedViewPost = {
  post?: {
    uri?: string;
    cid?: string;
    indexedAt?: string;
    author?: {
      did?: string;
      handle?: string;
      displayName?: string;
      avatar?: string;
    };
    record?: {
      text?: string;
      createdAt?: string;
    };
    embed?: BlueskyEmbedView;
  };
  reason?: {
    $type?: string;
    by?: {
      did?: string;
      handle?: string;
      displayName?: string;
      avatar?: string;
    };
    indexedAt?: string;
  };
};

export type BlueskyFeedResponse = {
  cursor?: string;
  feed?: BlueskyFeedViewPost[];
};

export type BlueskyFeedPageResult = {
  items: StatusItem[];
  cursor: string | null;
  hasMore: boolean;
  rateLimited: boolean;
  error?: string;
};

type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

const inFlightByKey = new Map<string, Promise<BlueskyFeedPageResult>>();
let rateLimitedUntilMs = 0;
let consecutiveRateLimits = 0;

export function resetBlueskyFeedStateForTests(): void {
  inFlightByKey.clear();
  rateLimitedUntilMs = 0;
  consecutiveRateLimits = 0;
}

export function parseRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  attempt: number,
  nowMs = Date.now(),
): number {
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.max(Math.round(seconds * 1000), 500), BLUESKY_MAX_BACKOFF_MS);
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate)) {
      const delta = parsedDate - nowMs;
      return Math.min(Math.max(delta, 500), BLUESKY_MAX_BACKOFF_MS);
    }
  }
  const exp = BLUESKY_BASE_BACKOFF_MS * Math.pow(2, Math.min(attempt, 5));
  return Math.min(exp, BLUESKY_MAX_BACKOFF_MS);
}

function unwrapMediaEmbed(
  embed: BlueskyEmbedView | undefined,
): BlueskyEmbedView | undefined {
  if (!embed) return undefined;
  if (embed.media && typeof embed.media === "object") {
    return embed.media;
  }
  return embed;
}

export function mapBlueskyFeedPostToStatusItem(
  entry: BlueskyFeedViewPost,
): StatusItem | null {
  const post = entry?.post;
  const uri = post?.uri?.trim();
  const did = post?.author?.did?.trim();
  if (!uri || !did) return null;

  const handle = post?.author?.handle?.trim() || "bsky.social";
  const displayName = post?.author?.displayName?.trim() || handle;
  const createdAt =
    post?.record?.createdAt || post?.indexedAt || new Date().toISOString();
  const textContent =
    typeof post?.record?.text === "string" && post.record.text.length > 0
      ? post.record.text
      : null;

  const mediaEmbed = unwrapMediaEmbed(post?.embed);
  const embedType = mediaEmbed?.$type ?? "";

  let type: StatusItem["type"] = "text";
  let imageUrl: string | null = null;
  let videoUrl: string | null = null;
  let videoPreviewUrl: string | null = null;
  let videoWidth: number | null = null;
  let videoHeight: number | null = null;

  if (
    embedType.includes("app.bsky.embed.video") &&
    typeof mediaEmbed?.playlist === "string" &&
    mediaEmbed.playlist.trim().length > 0
  ) {
    type = "video";
    videoUrl = mediaEmbed.playlist.trim();
    videoPreviewUrl =
      typeof mediaEmbed.thumbnail === "string" &&
      mediaEmbed.thumbnail.trim().length > 0
        ? mediaEmbed.thumbnail.trim()
        : null;
    videoWidth =
      typeof mediaEmbed.aspectRatio?.width === "number" &&
      mediaEmbed.aspectRatio.width > 0
        ? mediaEmbed.aspectRatio.width
        : null;
    videoHeight =
      typeof mediaEmbed.aspectRatio?.height === "number" &&
      mediaEmbed.aspectRatio.height > 0
        ? mediaEmbed.aspectRatio.height
        : null;
  } else if (
    embedType.includes("app.bsky.embed.images") &&
    Array.isArray(mediaEmbed?.images) &&
    mediaEmbed.images.length > 0
  ) {
    const firstImg = mediaEmbed.images[0];
    const resolvedUrl =
      firstImg?.fullsize?.trim() || firstImg?.thumb?.trim() || null;
    if (resolvedUrl) {
      type = "image";
      imageUrl = resolvedUrl;
    }
  }

  if (!textContent && !imageUrl && !videoUrl) {
    return null;
  }

  const repostBy =
    entry.reason?.$type === "app.bsky.feed.defs#reasonRepost" &&
    entry.reason.by?.did
      ? {
          id: `bsky-repost:${uri}:${entry.reason.by.did}`,
          user: {
            id: `bsky:${entry.reason.by.did}`,
            name:
              entry.reason.by.displayName?.trim() ||
              entry.reason.by.handle?.trim() ||
              "Bluesky User",
            username: entry.reason.by.handle?.trim() || "bsky.social",
            avatarUrl: entry.reason.by.avatar?.trim() || null,
          },
          quoteText: null,
          createdAt: entry.reason.indexedAt || createdAt,
        }
      : null;

  return {
    id: `bsky:${uri}`,
    userId: `bsky:${did}`,
    type,
    textContent,
    backgroundColor: null,
    imageUrl,
    videoUrl,
    videoPreviewUrl,
    videoWidth,
    videoHeight,
    visibility: "public",
    expiresAt: BLUESKY_READ_ONLY_EXPIRES_AT,
    createdAt,
    repost: repostBy,
    author: {
      id: `bsky:${did}`,
      name: displayName,
      username: handle,
      avatarUrl: post?.author?.avatar?.trim() || null,
    },
    isReadOnly: true,
    externalSource: "bluesky",
  };
}

function buildFeedRequestUrl(cursor: string | null, limit: number): string {
  const params = new URLSearchParams({
    feed: BLUESKY_WHATS_HOT_FEED_URI,
    limit: String(limit),
  });
  if (cursor) {
    params.set("cursor", cursor);
  }
  return `${BLUESKY_GET_FEED_ENDPOINT}?${params.toString()}`;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchBlueskyWhatsHotFeed(options?: {
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
}): Promise<BlueskyFeedPageResult> {
  if (!isBlueskyFeedEnabled()) {
    return { items: [], cursor: null, hasMore: false, rateLimited: false };
  }

  const cursor = options?.cursor?.trim() || null;
  const limit = Math.min(
    Math.max(options?.limit ?? BLUESKY_DEFAULT_PAGE_LIMIT, 1),
    50,
  );
  const nowMs = Date.now();
  if (nowMs < rateLimitedUntilMs) {
    return {
      items: [],
      cursor,
      hasMore: Boolean(cursor),
      rateLimited: true,
      error: "Bluesky rate limit cooldown active",
    };
  }

  const requestKey = `${cursor ?? "__first__"}:${limit}`;
  const existing = inFlightByKey.get(requestKey);
  if (existing) {
    return existing;
  }

  const fetchImpl: FetchLike =
    options?.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);

  const task = (async (): Promise<BlueskyFeedPageResult> => {
    const url = buildFeedRequestUrl(cursor, limit);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: options?.signal,
        });

        if (response.status === 429) {
          const retryMs = parseRetryAfterMs(
            response.headers.get("retry-after"),
            consecutiveRateLimits,
          );
          consecutiveRateLimits += 1;
          if (attempt === 0 && retryMs <= BLUESKY_INLINE_RETRY_MAX_MS) {
            await sleepMs(retryMs);
            continue;
          }
          rateLimitedUntilMs = Date.now() + retryMs;
          return {
            items: [],
            cursor,
            hasMore: Boolean(cursor),
            rateLimited: true,
            error: "HTTP 429 Too Many Requests",
          };
        }

        if (!response.ok) {
          return {
            items: [],
            cursor: null,
            hasMore: false,
            rateLimited: false,
            error: `HTTP ${response.status}`,
          };
        }

        consecutiveRateLimits = 0;
        rateLimitedUntilMs = 0;

        const payload = (await response.json()) as BlueskyFeedResponse;
        const rawFeed = Array.isArray(payload?.feed) ? payload.feed : [];
        const seen = new Set<string>();
        const items: StatusItem[] = [];
        for (const entry of rawFeed) {
          const mapped = mapBlueskyFeedPostToStatusItem(entry);
          if (!mapped || seen.has(mapped.id)) continue;
          seen.add(mapped.id);
          items.push(mapped);
        }

        const nextCursor =
          typeof payload?.cursor === "string" && payload.cursor.trim().length > 0
            ? payload.cursor.trim()
            : null;
        return {
          items,
          cursor: nextCursor,
          hasMore: Boolean(nextCursor && nextCursor !== cursor && items.length > 0),
          rateLimited: false,
        };
      } catch (err) {
        return {
          items: [],
          cursor: null,
          hasMore: false,
          rateLimited: false,
          error: err instanceof Error ? err.message : "Bluesky fetch failed",
        };
      }
    }

    return {
      items: [],
      cursor: null,
      hasMore: false,
      rateLimited: false,
    };
  })();

  inFlightByKey.set(requestKey, task);
  try {
    return await task;
  } finally {
    inFlightByKey.delete(requestKey);
  }
}
