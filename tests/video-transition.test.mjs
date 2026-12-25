import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  areStringSetsEqual,
  POSTER_FADE_DURATION_MS,
  reconcileMountedVideoIds,
  resolveEffectiveMute,
  resolveStableAspectRatio,
  shouldDeferVideoMountForScrollRestore,
  shouldPlayVideo,
  shouldShowVideoLoadingOverlay,
} from "../src/components/shared/video/video-transition-state.ts";

describe("Video transition state helpers", () => {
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

  it("keeps aspect ratio stable across minor track rounding differences", () => {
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
});
