import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";

import {
  BLUESKY_GET_FEED_ENDPOINT,
  BLUESKY_WHATS_HOT_FEED_URI,
  fetchBlueskyWhatsHotFeed,
  isBlueskyFeedEnabled,
  mapBlueskyFeedPostToStatusItem,
  parseRetryAfterMs,
  resetBlueskyFeedStateForTests,
} from "../src/services/bluesky/bluesky-feed.ts";

describe("Bluesky read-only What's Hot feed integration", () => {
  beforeEach(() => {
    resetBlueskyFeedStateForTests();
    delete process.env.EXPO_PUBLIC_BLUESKY_FEED_ENABLED;
  });

  it("maps text, image, video, recordWithMedia, and repost entries as strictly read-only StatusItems", () => {
    const textItem = mapBlueskyFeedPostToStatusItem({
      post: {
        uri: "at://did:plc:abc/app.bsky.feed.post/1",
        cid: "cid-1",
        author: {
          did: "did:plc:abc",
          handle: "alice.bsky.social",
          displayName: "Alice",
          avatar: "https://cdn.bsky.app/avatar.jpg",
        },
        record: {
          text: "Hello Bluesky!",
          createdAt: "2026-12-31T10:00:00.000Z",
        },
      },
    });
    assert.ok(textItem);
    assert.equal(textItem.id, "bsky:at://did:plc:abc/app.bsky.feed.post/1");
    assert.equal(textItem.type, "text");
    assert.equal(textItem.textContent, "Hello Bluesky!");
    assert.equal(textItem.isReadOnly, true);
    assert.equal(textItem.externalSource, "bluesky");
    assert.equal(textItem.author.username, "alice.bsky.social");

    const imageItem = mapBlueskyFeedPostToStatusItem({
      post: {
        uri: "at://did:plc:abc/app.bsky.feed.post/2",
        author: { did: "did:plc:abc", handle: "alice.bsky.social" },
        record: { text: "", createdAt: "2026-12-31T10:01:00.000Z" },
        embed: {
          $type: "app.bsky.embed.images#view",
          images: [
            {
              thumb: "https://cdn.bsky.app/thumb.jpg",
              fullsize: "https://cdn.bsky.app/full.jpg",
            },
          ],
        },
      },
    });
    assert.ok(imageItem);
    assert.equal(imageItem.type, "image");
    assert.equal(imageItem.imageUrl, "https://cdn.bsky.app/full.jpg");
    assert.equal(imageItem.isReadOnly, true);

    const videoItem = mapBlueskyFeedPostToStatusItem({
      post: {
        uri: "at://did:plc:abc/app.bsky.feed.post/3",
        author: { did: "did:plc:abc", handle: "alice.bsky.social" },
        record: { text: "Clip", createdAt: "2026-12-31T10:02:00.000Z" },
        embed: {
          $type: "app.bsky.embed.recordWithMedia#view",
          media: {
            $type: "app.bsky.embed.video#view",
            playlist: "https://video.bsky.app/watch/did:plc:abc/cid/playlist.m3u8",
            thumbnail: "https://video.bsky.app/watch/did:plc:abc/cid/thumb.jpg",
            aspectRatio: { width: 1080, height: 1920 },
          },
        },
      },
      reason: {
        $type: "app.bsky.feed.defs#reasonRepost",
        by: {
          did: "did:plc:rep",
          handle: "bob.bsky.social",
          displayName: "Bob",
        },
        indexedAt: "2026-12-31T10:05:00.000Z",
      },
    });
    assert.ok(videoItem);
    assert.equal(videoItem.type, "video");
    assert.equal(
      videoItem.videoUrl,
      "https://video.bsky.app/watch/did:plc:abc/cid/playlist.m3u8",
    );
    assert.equal(
      videoItem.videoPreviewUrl,
      "https://video.bsky.app/watch/did:plc:abc/cid/thumb.jpg",
    );
    assert.equal(videoItem.videoWidth, 1080);
    assert.equal(videoItem.videoHeight, 1920);
    assert.equal(videoItem.repost?.user.name, "Bob");
    assert.equal(videoItem.isReadOnly, true);

    assert.equal(mapBlueskyFeedPostToStatusItem({}), null);
  });

  it("queries the public What's Hot endpoint, deduplicates posts, and supports cursor pagination", async () => {
    const requestedUrls = [];
    const mockFetch = async (url) => {
      requestedUrls.push(url);
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          cursor: "cursor-page-2",
          feed: [
            {
              post: {
                uri: "at://did:plc:1/app.bsky.feed.post/a",
                author: { did: "did:plc:1", handle: "u1.bsky.social" },
                record: { text: "Post A", createdAt: "2026-12-31T10:00:00.000Z" },
              },
            },
            {
              post: {
                uri: "at://did:plc:1/app.bsky.feed.post/a",
                author: { did: "did:plc:1", handle: "u1.bsky.social" },
                record: { text: "Post A duplicate", createdAt: "2026-12-31T10:00:00.000Z" },
              },
            },
          ],
        }),
      };
    };

    const [r1, r2] = await Promise.all([
      fetchBlueskyWhatsHotFeed({ cursor: null, limit: 20, fetchImpl: mockFetch }),
      fetchBlueskyWhatsHotFeed({ cursor: null, limit: 20, fetchImpl: mockFetch }),
    ]);

    assert.equal(requestedUrls.length, 1);
    const parsed = new URL(requestedUrls[0]);
    assert.equal(
      `${parsed.origin}${parsed.pathname}`,
      BLUESKY_GET_FEED_ENDPOINT,
    );
    assert.equal(parsed.searchParams.get("feed"), BLUESKY_WHATS_HOT_FEED_URI);
    assert.equal(parsed.searchParams.get("cursor"), null);

    assert.equal(r1.items.length, 1);
    assert.equal(r1.cursor, "cursor-page-2");
    assert.equal(r1.hasMore, true);
    assert.equal(r2.items.length, 1);

    await fetchBlueskyWhatsHotFeed({
      cursor: "cursor-page-2",
      limit: 20,
      fetchImpl: mockFetch,
    });
    assert.equal(requestedUrls.length, 2);
    assert.equal(
      new URL(requestedUrls[1]).searchParams.get("cursor"),
      "cursor-page-2",
    );
  });

  it("respects HTTP 429 Retry-After backoff and fails gracefully without breaking QMeet Feed", async () => {
    assert.equal(parseRetryAfterMs("5", 0), 5000);
    assert.equal(parseRetryAfterMs(null, 0), 1500);
    assert.equal(parseRetryAfterMs(null, 2), 6000);

    let callCount = 0;
    const rateLimitedFetch = async () => {
      callCount += 1;
      return {
        ok: false,
        status: 429,
        headers: { get: (name) => (name.toLowerCase() === "retry-after" ? "10" : null) },
        json: async () => ({}),
      };
    };

    const res429 = await fetchBlueskyWhatsHotFeed({ fetchImpl: rateLimitedFetch });
    assert.equal(callCount, 1);
    assert.equal(res429.rateLimited, true);
    assert.deepEqual(res429.items, []);

    // Subsequent call during cooldown skips network hit
    const resCooldown = await fetchBlueskyWhatsHotFeed({ fetchImpl: rateLimitedFetch });
    assert.equal(callCount, 1);
    assert.equal(resCooldown.rateLimited, true);

    resetBlueskyFeedStateForTests();
    const throwingFetch = async () => {
      throw new Error("Network down");
    };
    const resErr = await fetchBlueskyWhatsHotFeed({ fetchImpl: throwingFetch });
    assert.deepEqual(resErr.items, []);
    assert.equal(resErr.hasMore, false);
    assert.equal(resErr.error, "Network down");
  });

  it("can be disabled via feature flag and enforces read-only UI in StatusCard and StatusMedia", () => {
    process.env.EXPO_PUBLIC_BLUESKY_FEED_ENABLED = "false";
    assert.equal(isBlueskyFeedEnabled(), false);

    const root = path.resolve(import.meta.dirname, "..");
    const statusCardSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusCard.tsx"),
      "utf8",
    );
    const statusMediaSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusMedia.tsx"),
      "utf8",
    );
    assert.match(statusCardSrc, /<StatusActions[\s\S]*disabled=\{isReadOnly\}/);
    assert.match(statusCardSrc, /disabled=\{isReadOnly\}/);
    assert.match(statusMediaSrc, /item\.isReadOnly \? "none" : "memory-disk"/);
    assert.match(statusMediaSrc, /!item\.isReadOnly && onOpenMedia/);
  });
});
