import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";

import {
  clearAllSavedVideoPositions,
  clearSavedVideoPosition,
  getSavedVideoPosition,
  getSavedVideoPositionCount,
  resolveVideoPositionKey,
  saveVideoPosition,
} from "../src/components/shared/video/video-position-cache.ts";

describe("video-position-cache", () => {
  beforeEach(() => {
    clearAllSavedVideoPositions();
  });

  it("resolves stable keys by videoId or token-stripped URI", () => {
    assert.equal(
      resolveVideoPositionKey("post-123", "https://cdn.example.com/v.mp4?token=abc"),
      "id:post-123",
    );
    assert.equal(
      resolveVideoPositionKey(undefined, "https://cdn.example.com/v.mp4?token=abc"),
      "uri:https://cdn.example.com/v.mp4",
    );
    assert.equal(resolveVideoPositionKey(undefined, ""), null);
  });

  it("preserves exact timestamps across repeated scroll-away and scroll-back cycles", () => {
    const keyA = resolveVideoPositionKey("video-a", "https://cdn.example.com/a.mp4");
    const keyB = resolveVideoPositionKey("video-b", "https://cdn.example.com/b.mp4");

    // Scroll down: watch A to 12.4s, leave A, watch B to 27.8s, leave B
    saveVideoPosition(keyA, 12.4, 60);
    saveVideoPosition(keyB, 27.8, 90);

    // Scroll back up to A -> resumes at 12.4s, continues to 18.9s
    assert.equal(getSavedVideoPosition(keyA), 12.4);
    saveVideoPosition(keyA, 18.9, 60);

    // Scroll back down to B -> resumes at 27.8s
    assert.equal(getSavedVideoPosition(keyB), 27.8);
    // Scroll back up to A again -> resumes at 18.9s
    assert.equal(getSavedVideoPosition(keyA), 18.9);
  });

  it("clears position near end of video or when explicitly cleared", () => {
    const key = resolveVideoPositionKey("video-end", "https://cdn.example.com/end.mp4");
    saveVideoPosition(key, 15.2, 30);
    assert.equal(getSavedVideoPosition(key), 15.2);

    // Reaching end of video resets resume position to 0
    saveVideoPosition(key, 29.85, 30);
    assert.equal(getSavedVideoPosition(key), 0);

    saveVideoPosition(key, 8.5, 30);
    clearSavedVideoPosition(key);
    assert.equal(getSavedVideoPosition(key), 0);
  });

  it("bounds memory usage via LRU eviction", () => {
    for (let i = 0; i < 300; i += 1) {
      saveVideoPosition(`id:v-${i}`, i + 1, 500);
    }
    assert.equal(getSavedVideoPositionCount(), 250);
    assert.equal(getSavedVideoPosition("id:v-0"), 0);
    assert.equal(getSavedVideoPosition("id:v-299"), 300);
  });
});
