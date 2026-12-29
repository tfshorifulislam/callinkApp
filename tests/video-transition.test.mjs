import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { statusVideoThumbKey } from "../src/services/media/status-media-urls.ts";
import {
  compressThumbnailAdaptively,
  MAX_PREVIEW_BYTES,
  TARGET_PREVIEW_MAX_BYTES,
} from "../src/services/media/thumbnail-compression.ts";

import {
  areStringSetsEqual,
  isPlayableVideoUri,
  POSTER_FADE_DURATION_MS,
  reconcileMountedVideoIds,
  resolveEffectiveMute,
  resolveStableAspectRatio,
  resolveVideoPosterUri,
  shouldDeferVideoMountForScrollRestore,
  shouldMountReelVideo,
  shouldPlayVideo,
  shouldShowPosterOverlay,
  shouldShowVideoLoadingOverlay,
} from "../src/components/shared/video/video-transition-state.ts";

describe("Video transition state helpers", () => {
  it("keeps poster visible until first frame renders, and hides on error or missing poster", () => {
    assert.equal(
      shouldShowPosterOverlay({
        hasRenderedFirstFrame: false,
        hasPosterSource: true,
        playerStatus: "loading",
      }),
      true,
    );
    assert.equal(
      shouldShowPosterOverlay({
        hasRenderedFirstFrame: false,
        hasPosterSource: true,
        playerStatus: "readyToPlay",
      }),
      true,
    );
    assert.equal(
      shouldShowPosterOverlay({
        hasRenderedFirstFrame: true,
        hasPosterSource: true,
        playerStatus: "readyToPlay",
      }),
      false,
    );
    assert.equal(
      shouldShowPosterOverlay({
        hasRenderedFirstFrame: false,
        hasPosterSource: false,
        playerStatus: "loading",
      }),
      false,
    );
    assert.equal(
      shouldShowPosterOverlay({
        hasRenderedFirstFrame: false,
        hasPosterSource: true,
        playerStatus: "error",
      }),
      false,
    );
  });

  it("keeps loading indicator visible through readyToPlay until onFirstFrameRender fires", () => {
    assert.equal(
      shouldShowVideoLoadingOverlay({
        hasPlayerSource: true,
        isActive: true,
        isUserPaused: false,
        hasFinished: false,
        hasRenderedFirstFrame: false,
        playerStatus: "idle",
      }),
      true,
    );
    assert.equal(
      shouldShowVideoLoadingOverlay({
        hasPlayerSource: true,
        isActive: true,
        isUserPaused: false,
        hasFinished: false,
        hasRenderedFirstFrame: false,
        playerStatus: "loading",
      }),
      true,
    );
    assert.equal(
      shouldShowVideoLoadingOverlay({
        hasPlayerSource: true,
        isActive: true,
        isUserPaused: false,
        hasFinished: false,
        hasRenderedFirstFrame: false,
        playerStatus: "readyToPlay",
      }),
      true,
    );
    assert.equal(
      shouldShowVideoLoadingOverlay({
        hasPlayerSource: true,
        isActive: true,
        isUserPaused: false,
        hasFinished: false,
        hasRenderedFirstFrame: true,
        playerStatus: "readyToPlay",
      }),
      false,
    );
    assert.equal(
      shouldShowVideoLoadingOverlay({
        hasPlayerSource: true,
        isActive: true,
        isUserPaused: false,
        hasFinished: false,
        hasRenderedFirstFrame: true,
        playerStatus: "loading",
      }),
      true,
    );
    assert.equal(
      shouldShowVideoLoadingOverlay({
        hasPlayerSource: true,
        isActive: true,
        isUserPaused: false,
        hasFinished: false,
        hasRenderedFirstFrame: false,
        playerStatus: "error",
      }),
      false,
    );
  });

  it("forces inactive players muted and prevents inactive playback", () => {
    assert.equal(resolveEffectiveMute(false, false), true);
    assert.equal(resolveEffectiveMute(true, false), true);
    assert.equal(resolveEffectiveMute(false, true), false);
    assert.equal(resolveEffectiveMute(true, true), true);

    assert.equal(shouldPlayVideo(false, true), false);
    assert.equal(shouldPlayVideo(true, false), false);
    assert.equal(shouldPlayVideo(true, true), true);
  });

  it("keeps aspect ratio stable across minor thumbnail vs track rounding differences", () => {
    assert.equal(POSTER_FADE_DURATION_MS, 160);
    assert.equal(resolveStableAspectRatio(0.564, 0.5625), 0.5625);
    assert.equal(resolveStableAspectRatio(16 / 9, 4 / 5), 16 / 9);
    assert.equal(resolveStableAspectRatio(null, 0.75), 0.75);
    assert.equal(resolveStableAspectRatio(null, null), 4 / 5);
  });

  it("retains leaving video mounted while visible and unmounts once offscreen", () => {
    const initial = reconcileMountedVideoIds({
      currentMountedIds: new Set(),
      activeVideoId: "v1",
      visibleIds: new Set(["v1", "v2"]),
      isPaneActive: true,
      isAppActive: true,
    });
    assert.deepEqual([...initial], ["v1"]);

    // Scrolling downward: v1 leaves 60% active threshold but is still >=1% visible
    const leaving = reconcileMountedVideoIds({
      currentMountedIds: initial,
      activeVideoId: "v2",
      visibleIds: new Set(["v1", "v2"]),
      isPaneActive: true,
      isAppActive: true,
    });
    assert.deepEqual([...leaving], ["v1", "v2"]);

    // v1 completely exits viewport (<1% visible): unmounts offscreen
    const offscreen = reconcileMountedVideoIds({
      currentMountedIds: leaving,
      activeVideoId: "v2",
      visibleIds: new Set(["v2", "v3"]),
      isPaneActive: true,
      isAppActive: true,
    });
    assert.deepEqual([...offscreen], ["v2"]);
    assert.equal(areStringSetsEqual(offscreen, new Set(["v2"])), true);

    // App backgrounds or pane switches: unmounts mounted players
    const backgrounded = reconcileMountedVideoIds({
      currentMountedIds: offscreen,
      activeVideoId: "v2",
      visibleIds: new Set(["v2"]),
      isPaneActive: true,
      isAppActive: false,
    });
    assert.deepEqual([...backgrounded], []);
  });

  it("caps mounted feed video players to at most 2 even when 3+ videos are visible", () => {
    const step1 = reconcileMountedVideoIds({
      currentMountedIds: new Set(["v1", "v2"]),
      activeVideoId: "v3",
      visibleIds: new Set(["v1", "v2", "v3"]),
      isPaneActive: true,
      isAppActive: true,
    });
    assert.deepEqual([...step1], ["v2", "v3"]);
    assert.equal(step1.size, 2);
  });

  it("defers video mount on profile reopen until saved scroll position is restored", () => {
    assert.equal(
      shouldDeferVideoMountForScrollRestore({
        singleAuthorId: "user-2",
        initialScrollOffset: 640,
        restoredAuthorId: null,
        itemCount: 3,
      }),
      true,
    );
    assert.equal(
      shouldDeferVideoMountForScrollRestore({
        singleAuthorId: "user-2",
        initialScrollOffset: 640,
        restoredAuthorId: "user-2",
        itemCount: 3,
      }),
      false,
    );
    assert.equal(
      shouldDeferVideoMountForScrollRestore({
        singleAuthorId: "user-2",
        initialScrollOffset: 0,
        restoredAuthorId: null,
        itemCount: 3,
      }),
      false,
    );
    assert.equal(
      shouldDeferVideoMountForScrollRestore({
        singleAuthorId: null,
        initialScrollOffset: 640,
        restoredAuthorId: null,
        itemCount: 3,
      }),
      false,
    );
  });

  it("generates and persists local-only video thumbnails without remote extraction or separate upload", () => {
    assert.equal(statusVideoThumbKey("post-123"), "status-video-thumb:post-123");

    const root = path.resolve(import.meta.dirname, "..");
    const videoMetaSrc = fs.readFileSync(
      path.join(root, "src/services/media/video-meta.ts"),
      "utf8",
    );
    const composerSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusComposerModal.tsx"),
      "utf8",
    );
    const previewSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusComposerPreview.tsx"),
      "utf8",
    );
    const statusesApiSrc = fs.readFileSync(
      path.join(root, "src/services/api/statuses.api.ts"),
      "utf8",
    );
    const statusMediaSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusMedia.tsx"),
      "utf8",
    );
    const viewerSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusMediaViewer.tsx"),
      "utf8",
    );

    // Strictly blocks remote http(s) URLs from throwaway ExoPlayer / MediaMetadataRetriever
    assert.match(videoMetaSrc, /\^https\?:\\\/\\\//i);
    assert.match(videoMetaSrc, /compressAndSaveVideoThumbnail/);
    assert.ok(!videoMetaSrc.includes("logMediaRequestDiag"));
    assert.match(previewSrc, /onLocalThumbnailCaptured=\{onVideoThumbnailCaptured\}/);
    assert.match(previewSrc, /posterSource=\{thumbnailUri \? \{ uri: thumbnailUri \} : null\}/);
    assert.match(composerSrc, /compressAndSaveVideoThumbnail/);
    assert.match(composerSrc, /thumbnailUri:\s*savedThumb\?\.uri \?\? videoThumbnailUri \?\? null/);
    assert.ok(!composerSrc.includes("createVideoPlayer"));
    assert.match(statusesApiSrc, /persistCachedMediaFile/);
    assert.match(statusesApiSrc, /uploadVideoPreviewToB2/);
    assert.match(statusesApiSrc, /previewByteSize/);
    assert.match(statusesApiSrc, /previewPublicId/);
    assert.match(statusesApiSrc, /previewUploadToken/);
    assert.match(statusesApiSrc, /statusVideoThumbKey\(createdRes\.data\.id\)/);
    assert.ok(!statusesApiSrc.includes("thumbnailUploadUrl"));
    assert.ok(!statusesApiSrc.includes("uploadPresignedPutFile"));
    assert.match(statusMediaSrc, /videoPreviewUrl/);
    assert.match(statusMediaSrc, /statusVideoThumbKey\(item\.id\)/);
    assert.match(statusMediaSrc, /!localVideoUri \|\|/);
    assert.match(viewerSrc, /videoPreviewUrl/);
    assert.match(viewerSrc, /statusVideoThumbKey\(effectiveItem\.id\)/);
  });

  it("keeps cached WebP poster visible through initialization and buffering, then fades smoothly on onFirstFrameRender", () => {
    const localThumb =
      "file:///app/files/callink_offline_cache/shared-media/status-video-thumb_p1__thumb-p1.webp";
    const remoteThumb =
      "https://worker.example/qmeet/statuses/u/thumb.webp?token=abc";

    assert.equal(
      resolveVideoPosterUri({
        candidates: [null, undefined, localThumb, remoteThumb],
        canAttempt: () => true,
      }),
      localThumb,
    );
    assert.equal(
      resolveVideoPosterUri({
        candidates: [remoteThumb, localThumb],
        canAttempt: (uri) => uri !== remoteThumb,
      }),
      localThumb,
    );
    assert.equal(
      resolveVideoPosterUri({
        candidates: [localThumb, remoteThumb],
        failedUris: new Set([localThumb]),
        canAttempt: () => true,
      }),
      remoteThumb,
    );
    assert.equal(
      resolveVideoPosterUri({
        candidates: [localThumb],
        failedUris: new Set([localThumb]),
        canAttempt: () => true,
      }),
      null,
    );

    for (const playerStatus of ["idle", "loading", "readyToPlay", undefined]) {
      assert.equal(
        shouldShowPosterOverlay({
          hasRenderedFirstFrame: false,
          hasPosterSource: true,
          playerStatus,
        }),
        true,
      );
    }
    assert.equal(shouldPlayVideo(true, true), true);
    assert.equal(
      shouldShowPosterOverlay({
        hasRenderedFirstFrame: true,
        hasPosterSource: true,
        playerStatus: "readyToPlay",
      }),
      false,
    );

    const root = path.resolve(import.meta.dirname, "..");
    const offlineCacheSrc = fs.readFileSync(
      path.join(root, "src/services/cache/offline-cache.ts"),
      "utf8",
    );
    const statusMediaSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusMedia.tsx"),
      "utf8",
    );
    const viewerSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusMediaViewer.tsx"),
      "utf8",
    );
    const playerSrc = fs.readFileSync(
      path.join(root, "src/components/shared/video/StatusVideoPlayer.tsx"),
      "utf8",
    );

    assert.match(offlineCacheSrc, /loadMediaIndexSync/);
    assert.match(offlineCacheSrc, /persistTouch:\s*false/);
    assert.match(statusMediaSrc, /resolveVideoPosterUri/);
    assert.match(statusMediaSrc, /POSTER_FADE_DURATION_MS/);
    assert.match(statusMediaSrc, /onFirstFrameReset=\{handleFirstFrameReset\}/);
    assert.match(statusMediaSrc, /onError=\{handlePosterError\}/);
    assert.match(statusMediaSrc, /shouldShowPosterOverlay/);
    assert.match(viewerSrc, /resolveVideoPosterUri/);
    assert.match(viewerSrc, /getCachedVideoMeta\(resolvedRemoteUrl\)/);
    assert.match(viewerSrc, /onPosterError=\{handlePosterError\}/);
    assert.match(playerSrc, /POSTER_FADE_DURATION_MS/);
    assert.match(playerSrc, /onFirstFrameReset\?\.\(\)/);
    assert.match(playerSrc, /onPosterError/);
    assert.ok(!playerSrc.includes("maxWidth: 360"));
  });

  it("compresses thumbnails at original dimensions first, resizing proportionally only when needed for 10-20 KB target and 250 KB cap", async () => {
    const deleted = [];
    const calls = [];

    // Case 1: Original 1080x1920 reaches <= 20 KB via quality step -> no resize
    const keptOriginal = await compressThumbnailAdaptively({
      originalWidth: 1080,
      originalHeight: 1920,
      deleteFile: (uri) => deleted.push(uri),
      encode: async (targetWidth, quality) => {
        calls.push({ targetWidth, quality });
        const sizeBytes = quality >= 0.7 ? 28 * 1024 : 16 * 1024;
        return {
          uri: `file:///tmp/orig-${targetWidth ?? "orig"}-${quality}.webp`,
          width: 1080,
          height: 1920,
          aspectRatio: 1080 / 1920,
          sizeBytes,
        };
      },
    });
    assert.equal(keptOriginal?.width, 1080);
    assert.equal(keptOriginal?.height, 1920);
    assert.equal(keptOriginal?.sizeBytes, 16 * 1024);
    assert.equal(
      calls.every((c) => c.targetWidth === null),
      true,
    );
    assert.deepEqual(deleted, ["file:///tmp/orig-orig-0.78.webp"]);

    // Case 2: Original dimensions stay > 20 KB; resizes proportionally until <= 20 KB and enforces 250 KB cap
    deleted.length = 0;
    calls.length = 0;
    const resized = await compressThumbnailAdaptively({
      originalWidth: 1080,
      originalHeight: 1920,
      deleteFile: (uri) => deleted.push(uri),
      encode: async (targetWidth, quality) => {
        calls.push({ targetWidth, quality });
        const width = targetWidth ?? 1080;
        const height = Math.round((width * 1920) / 1080);
        // Oversized (>250KB) at full res + 0.78, >20KB at full res, <=20KB at 0.75x (810w) + 0.56
        const sizeBytes =
          width === 1080 && quality >= 0.75
            ? MAX_PREVIEW_BYTES + 1024
            : width === 1080
              ? 35 * 1024
              : width >= 810 && quality >= 0.7
                ? 24 * 1024
                : 15 * 1024;
        return {
          uri: `file:///tmp/r-${width}-${quality}.webp`,
          width,
          height,
          aspectRatio: width / height,
          sizeBytes,
        };
      },
    });
    assert.ok(resized);
    assert.equal(resized.width, 810);
    assert.equal(resized.height, 1440);
    assert.ok(resized.sizeBytes <= TARGET_PREVIEW_MAX_BYTES);
    assert.ok(Math.abs((resized.aspectRatio ?? 0) - 1080 / 1920) < 0.001);
  });

  it("preserves portrait, landscape, and square video aspect ratios from metadata/thumbnail before sourceLoad without height shift", () => {
    const cases = [
      { label: "portrait 9:16", width: 1080, height: 1920 },
      { label: "landscape 16:9", width: 1920, height: 1080 },
      { label: "square 1:1", width: 1080, height: 1080 },
    ];
    for (const c of cases) {
      const initialRatio = c.width / c.height;
      const beforeSourceLoad = resolveStableAspectRatio(undefined, initialRatio);
      const afterSourceLoad = resolveStableAspectRatio(
        c.width / c.height,
        initialRatio,
      );
      assert.equal(beforeSourceLoad, initialRatio, c.label);
      assert.equal(afterSourceLoad, beforeSourceLoad, c.label);
    }

    const root = path.resolve(import.meta.dirname, "..");
    const statusMediaSrc = fs.readFileSync(
      path.join(root, "src/components/home/StatusMedia.tsx"),
      "utf8",
    );
    assert.match(statusMediaSrc, /item\.videoWidth/);
    assert.match(statusMediaSrc, /item\.videoHeight/);
    assert.match(statusMediaSrc, /onLoad=\{handlePosterLoad\}/);
  });

  it("validates playable video URIs and bounds mounted Reels players to active + next", () => {
    assert.equal(isPlayableVideoUri("https://cdn.example.com/reel.mp4"), true);
    assert.equal(isPlayableVideoUri("file:///data/user/0/reel.mp4"), true);
    assert.equal(isPlayableVideoUri("content://media/external/video/1"), true);
    assert.equal(isPlayableVideoUri("/var/mobile/reel.mp4"), true);
    assert.equal(isPlayableVideoUri(""), false);
    assert.equal(isPlayableVideoUri("   "), false);
    assert.equal(isPlayableVideoUri("not a valid url"), false);
    assert.equal(isPlayableVideoUri("javascript:alert(1)"), false);
    assert.equal(isPlayableVideoUri(null), false);

    assert.equal(shouldMountReelVideo({ index: 2, activeIndex: 2, isScreenActive: true }), true);
    assert.equal(shouldMountReelVideo({ index: 3, activeIndex: 2, isScreenActive: true }), true);
    assert.equal(shouldMountReelVideo({ index: 1, activeIndex: 2, isScreenActive: true }), false);
    assert.equal(shouldMountReelVideo({ index: 4, activeIndex: 2, isScreenActive: true }), false);
    assert.equal(shouldMountReelVideo({ index: 2, activeIndex: 2, isScreenActive: false }), false);
  });
});
