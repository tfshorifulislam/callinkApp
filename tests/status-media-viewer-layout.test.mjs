import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { computeContainMediaBox } from "../src/components/home/status-media-viewer-layout.ts";

describe("computeContainMediaBox", () => {
  const portraitScreen = { width: 390, height: 844 };
  const landscapeScreen = { width: 844, height: 390 };

  it("fits portrait 9:16 video on portrait phone without cropping or stretching", () => {
    const box = computeContainMediaBox(
      portraitScreen.width,
      portraitScreen.height,
      9 / 16,
    );
    assert.ok(box);
    assert.equal(box.width, 390);
    assert.ok(Math.abs(box.height - 390 / (9 / 16)) < 1e-6);
    assert.ok(box.height <= portraitScreen.height);
    assert.ok(Math.abs(box.width / box.height - 9 / 16) < 1e-6);
  });

  it("fits ultra-tall 9:21 portrait video within screen height with horizontal letterboxing", () => {
    const box = computeContainMediaBox(
      portraitScreen.width,
      portraitScreen.height,
      9 / 21,
    );
    assert.ok(box);
    assert.equal(box.height, 844);
    assert.ok(Math.abs(box.width - 844 * (9 / 21)) < 1e-6);
    assert.ok(box.width <= portraitScreen.width);
    assert.ok(Math.abs(box.width / box.height - 9 / 21) < 1e-6);
  });

  it("fits landscape 16:9 video on portrait phone with vertical letterboxing", () => {
    const box = computeContainMediaBox(
      portraitScreen.width,
      portraitScreen.height,
      16 / 9,
    );
    assert.ok(box);
    assert.equal(box.width, 390);
    assert.ok(Math.abs(box.height - 390 / (16 / 9)) < 1e-6);
    assert.ok(box.height <= portraitScreen.height);
    assert.ok(Math.abs(box.width / box.height - 16 / 9) < 1e-6);
  });

  it("fits landscape 16:9 and portrait 9:16 videos on landscape screen", () => {
    const landscapeBox = computeContainMediaBox(
      landscapeScreen.width,
      landscapeScreen.height,
      16 / 9,
    );
    assert.ok(landscapeBox);
    assert.equal(landscapeBox.height, 390);
    assert.ok(Math.abs(landscapeBox.width - 390 * (16 / 9)) < 1e-6);
    assert.ok(landscapeBox.width <= landscapeScreen.width);

    const portraitBox = computeContainMediaBox(
      landscapeScreen.width,
      landscapeScreen.height,
      9 / 16,
    );
    assert.ok(portraitBox);
    assert.equal(portraitBox.height, 390);
    assert.ok(Math.abs(portraitBox.width - 390 * (9 / 16)) < 1e-6);
    assert.ok(portraitBox.width <= landscapeScreen.width);
  });

  it("fits square 1:1 video on both portrait and landscape screens", () => {
    const onPortrait = computeContainMediaBox(
      portraitScreen.width,
      portraitScreen.height,
      1,
    );
    assert.deepEqual(onPortrait, { width: 390, height: 390 });

    const onLandscape = computeContainMediaBox(
      landscapeScreen.width,
      landscapeScreen.height,
      1,
    );
    assert.deepEqual(onLandscape, { width: 390, height: 390 });
  });

  it("falls back to full container dimensions before aspect ratio resolves and null for invalid containers", () => {
    assert.deepEqual(computeContainMediaBox(390, 844, null), {
      width: 390,
      height: 844,
    });
    assert.deepEqual(computeContainMediaBox(390, 844, 0), {
      width: 390,
      height: 844,
    });
    assert.equal(computeContainMediaBox(0, 844, 16 / 9), null);
    assert.equal(computeContainMediaBox(390, 0, 16 / 9), null);
  });
});
