import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildMediaBoxSizingStyle,
  snapMediaHeightToPixel,
} from '../src/components/home/status-media-layout.ts';

const makeRounder = (scale) => (size) => Math.round(size * scale) / scale;

describe('status-media-layout', () => {
  it('snaps dynamic aspectRatio heights to exact physical pixel boundaries', () => {
    const round3x = makeRounder(3);
    const height = snapMediaHeightToPixel(314, 1.3333333333, round3x);
    assert.ok(height !== undefined);
    // Physical pixels (height * 3) must be an exact integer.
    assert.equal(Math.round(height * 3), height * 3);

    const round275x = makeRounder(2.75);
    const height275 = snapMediaHeightToPixel(314, 4 / 5, round275x);
    assert.ok(height275 !== undefined);
    assert.equal(Math.round(height275 * 2.75), height275 * 2.75);
  });

  it('falls back to aspectRatio when width or ratio is invalid', () => {
    const round2x = makeRounder(2);
    assert.deepEqual(buildMediaBoxSizingStyle(0, 4 / 5, round2x), {
      aspectRatio: 4 / 5,
    });
    assert.deepEqual(buildMediaBoxSizingStyle(300, 0, round2x), {
      aspectRatio: 0,
    });
    assert.deepEqual(buildMediaBoxSizingStyle(300, 1.5, round2x), {
      height: 200,
    });
  });
});
