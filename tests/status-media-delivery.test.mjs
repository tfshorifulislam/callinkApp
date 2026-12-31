import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import {
  canAttemptMediaLoad,
  classifyMediaError,
  clearMediaLoadFailure,
  extractDiagnosticMediaKey,
  isWorkerMediaUrl,
  isWorkerMediaUrlExpired,
  parseWorkerJwtExp,
  recordMediaLoadFailure,
  requestStatusMediaRefresh,
  resetStatusMediaUrlStateForTests,
  resolveMountedPlayerUri,
  resolveSessionStableMediaUri,
  resolveStableRemoteMediaUri,
  stripMediaUrlToken,
  subscribeStatusMediaRefreshed,
} from "../src/services/media/status-media-urls.ts";

function makeFakeWorkerUrl(
  payload,
  path = "qmeet/statuses/user-1/video.mp4",
) {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
    "utf8",
  ).toString("base64url");
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  return `https://qmeet-media.tfshorifulislam.workers.dev/${path}?token=${headerB64}.${payloadB64}.fakesig`;
}

describe("Status media JWT guard, deduplication, and retry controls", () => {
  beforeEach(() => {
    resetStatusMediaUrlStateForTests();
  });

  it("detects valid vs expired vs malformed Worker JWT URLs without blocking local or Cloudinary URLs", () => {
    const now = 1_700_000_000;
    const validUrl = makeFakeWorkerUrl({
      sub: "user-1",
      key: "qmeet/statuses/user-1/video.mp4",
      purpose: "media",
      exp: now + 3600,
    });
    const expiredUrl = makeFakeWorkerUrl({
      sub: "user-1",
      key: "qmeet/statuses/user-1/video.mp4",
      purpose: "media",
      exp: now - 10,
    });
    const nearExpiryUrl = makeFakeWorkerUrl({
      sub: "user-1",
      key: "qmeet/statuses/user-1/video.mp4",
      purpose: "media",
      exp: now + 10,
    });
    const wrongPurposeUrl = makeFakeWorkerUrl({
      sub: "user-1",
      key: "qmeet/statuses/user-1/video.mp4",
      purpose: "auth",
      exp: now + 3600,
    });
    const malformedUrl =
      "https://qmeet-media.tfshorifulislam.workers.dev/qmeet/statuses/u/v.mp4?token=not-a-jwt";

    assert.equal(isWorkerMediaUrl(validUrl), true);
    assert.equal(parseWorkerJwtExp(validUrl), now + 3600);
    assert.equal(
      isWorkerMediaUrlExpired(validUrl, { nowSeconds: now, skewSeconds: 30 }),
      false,
    );
    assert.equal(
      isWorkerMediaUrlExpired(expiredUrl, { nowSeconds: now, skewSeconds: 30 }),
      true,
    );
    assert.equal(
      isWorkerMediaUrlExpired(nearExpiryUrl, {
        nowSeconds: now,
        skewSeconds: 30,
      }),
      true,
    );
    assert.equal(
      isWorkerMediaUrlExpired(wrongPurposeUrl, { nowSeconds: now }),
      true,
    );
    assert.equal(
      isWorkerMediaUrlExpired(malformedUrl, { nowSeconds: now }),
      true,
    );

    assert.equal(isWorkerMediaUrl("file:///data/user/0/video.mp4"), false);
    assert.equal(
      isWorkerMediaUrlExpired("file:///data/user/0/video.mp4"),
      false,
    );
    assert.equal(
      isWorkerMediaUrlExpired(
        "https://res.cloudinary.com/demo/image/upload/v1/sample.jpg",
      ),
      false,
    );
  });

  it("strips ?token= from Worker URLs for stable cache keys across token refreshes", () => {
    const now = 1_700_000_000;
    const urlA = makeFakeWorkerUrl({
      sub: "u",
      key: "qmeet/statuses/u/img.webp",
      purpose: "media",
      exp: now + 3600,
    });
    const urlB = makeFakeWorkerUrl({
      sub: "u",
      key: "qmeet/statuses/u/img.webp",
      purpose: "media",
      exp: now + 7200,
    });

    assert.notEqual(urlA, urlB);
    assert.equal(stripMediaUrlToken(urlA), stripMediaUrlToken(urlB));
    assert.equal(
      stripMediaUrlToken(urlA),
      "https://qmeet-media.tfshorifulislam.workers.dev/qmeet/statuses/user-1/video.mp4",
    );
    assert.equal(
      stripMediaUrlToken("file:///cache/img.webp"),
      "file:///cache/img.webp",
    );
  });

  it("stops retries immediately on 401/invalid-jwt/permanent errors and allows only bounded retries on transient errors", () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const url = makeFakeWorkerUrl({
      sub: "u",
      key: "qmeet/statuses/user-1/video.mp4",
      purpose: "media",
      exp: futureExp,
    });

    assert.equal(classifyMediaError("Response code: 401"), "auth_expired");
    assert.equal(classifyMediaError("Invalid or expired token"), "auth_expired");
    assert.equal(classifyMediaError("Response code: 404"), "permanent");
    assert.equal(classifyMediaError("SocketTimeoutException"), "transient");

    // Auth failure -> 0 retries, URI immediately blocked
    const authRes = recordMediaLoadFailure(url, "Response code: 401");
    assert.equal(authRes.kind, "auth_expired");
    assert.equal(authRes.shouldRetry, false);
    assert.equal(authRes.retryDelayMs, null);
    assert.equal(canAttemptMediaLoad(url), false);

    // A fresh refreshed token URL for the same object is allowed
    const refreshedUrl = makeFakeWorkerUrl({
      sub: "u",
      key: "qmeet/statuses/user-1/video.mp4",
      purpose: "media",
      exp: futureExp + 1800,
    });
    assert.equal(canAttemptMediaLoad(refreshedUrl), true);

    // Transient failures -> max 2 bounded retries with backoff, then blocked in cooldown
    const t1 = recordMediaLoadFailure(refreshedUrl, "SocketTimeoutException");
    assert.equal(t1.kind, "transient");
    assert.equal(t1.shouldRetry, true);
    assert.equal(t1.retryDelayMs, 2000);

    const t2 = recordMediaLoadFailure(refreshedUrl, "Response code: 503");
    assert.equal(t2.kind, "transient");
    assert.equal(t2.shouldRetry, true);
    assert.equal(t2.retryDelayMs, 5000);

    const t3 = recordMediaLoadFailure(refreshedUrl, "Response code: 503");
    assert.equal(t3.kind, "transient");
    assert.equal(t3.shouldRetry, false);
    assert.equal(canAttemptMediaLoad(refreshedUrl), false);

    clearMediaLoadFailure(refreshedUrl);
    assert.equal(canAttemptMediaLoad(refreshedUrl), true);
  });

  it("deduplicates concurrent status media refreshes and enforces cooldown", async () => {
    let fetchCount = 0;
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const freshUrl = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: futureExp,
    });

    const received = [];
    const unsub = subscribeStatusMediaRefreshed((item) => {
      received.push(item);
    });

    const fetcher = async (id) => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 10));
      return {
        id,
        imageUrl: null,
        videoUrl: freshUrl,
        audioUrl: null,
      };
    };

    const [r1, r2, r3] = await Promise.all([
      requestStatusMediaRefresh("status-1", fetcher, 10_000),
      requestStatusMediaRefresh("status-1", fetcher, 10_000),
      requestStatusMediaRefresh("status-1", fetcher, 10_000),
    ]);

    assert.equal(fetchCount, 1);
    assert.equal(r1?.videoUrl, freshUrl);
    assert.equal(r2?.videoUrl, freshUrl);
    assert.equal(r3?.videoUrl, freshUrl);
    assert.equal(received.length, 1);

    // Immediate follow-up within 30s cooldown is suppressed (prevents loops)
    const rCooldown = await requestStatusMediaRefresh(
      "status-1",
      fetcher,
      20_000,
    );
    assert.equal(rCooldown, null);
    assert.equal(fetchCount, 1);

    // After 30s cooldown passes, a new refresh is allowed
    const rAfterCooldown = await requestStatusMediaRefresh(
      "status-1",
      fetcher,
      45_000,
    );
    assert.equal(rAfterCooldown?.videoUrl, freshUrl);
    assert.equal(fetchCount, 2);

    unsub();
  });

  it("pins valid remote URIs across token-only rotations while upgrading to local files or fresh tokens after expiry", () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const token1 = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: futureExp,
    });
    const token2 = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: futureExp + 1800,
    });
    const expiredToken = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: Math.floor(Date.now() / 1000) - 60,
    });

    // Healthy token stays pinned when only ?token= rotated
    assert.equal(resolveStableRemoteMediaUri(token1, token2), token1);
    // Expired pinned token immediately switches to fresh token
    assert.equal(resolveStableRemoteMediaUri(expiredToken, token2), token2);
    // Remote HTTP URI upgrades immediately to local file:// URI
    assert.equal(
      resolveStableRemoteMediaUri(token1, "file:///cache/vid.mp4"),
      "file:///cache/vid.mp4",
    );
    assert.equal(
      extractDiagnosticMediaKey(token1),
      "qmeet/statuses/user-1/video.mp4",
    );
  });

  it("pins valid Worker URLs across remounts/components and switches after expiry or error", () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const token1 = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: futureExp,
    });
    const token2 = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: futureExp + 1800,
    });

    assert.equal(resolveSessionStableMediaUri(token1), token1);
    // Second mount / sibling component with rotated token reuses pinned URI for cache hit
    assert.equal(resolveSessionStableMediaUri(token2), token1);
    // Local files pass through untouched
    assert.equal(
      resolveSessionStableMediaUri("file:///cache/vid.mp4"),
      "file:///cache/vid.mp4",
    );

    // If pinned URI fails auth, a fresh valid token replaces it immediately
    recordMediaLoadFailure(token1, "Response code: 401");
    assert.equal(resolveSessionStableMediaUri(token2), token2);
  });

  it("preserves already-mounted player URI even when a local file URI resolves later", () => {
    const futureExp = Math.floor(Date.now() / 1000) + 3600;
    const token1 = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: futureExp,
    });
    const token2 = makeFakeWorkerUrl({
      sub: "u1",
      key: "qmeet/statuses/u1/vid.mp4",
      purpose: "media",
      exp: futureExp + 1800,
    });

    // Already-mounted player keeps token1 across token rotation AND local file:// arrival
    assert.equal(resolveMountedPlayerUri(token1, token2), token1);
    assert.equal(
      resolveMountedPlayerUri(token1, "file:///cache/vid.mp4"),
      token1,
    );

    // If the pinned URI fails/expires, it switches to the new URI
    recordMediaLoadFailure(token1, "Response code: 401");
    assert.equal(
      resolveMountedPlayerUri(token1, "file:///cache/vid.mp4"),
      "file:///cache/vid.mp4",
    );
  });
});
