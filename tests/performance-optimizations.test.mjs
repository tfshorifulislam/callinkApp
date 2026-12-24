import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildImageResizeActions,
  MAX_UPLOAD_IMAGE_WIDTH,
} from '../src/services/media/image-resize.ts';
import {
  isHomeCacheScope,
  MAX_SHARED_CACHE_BYTES,
  selectEvictedMediaKeys,
} from '../src/services/cache/cache-budget.ts';

describe('Performance & mobile data optimizations', () => {
  it('resizes oversized images to max 1440px width and never upscales smaller images', () => {
    assert.equal(MAX_UPLOAD_IMAGE_WIDTH, 1440);
    assert.deepEqual(buildImageResizeActions(4000), [{ resize: { width: 1440 } }]);
    assert.deepEqual(buildImageResizeActions(1441), [{ resize: { width: 1440 } }]);
    assert.deepEqual(buildImageResizeActions(1440), []);
    assert.deepEqual(buildImageResizeActions(1080), []);
    assert.deepEqual(buildImageResizeActions(720), []);
    assert.deepEqual(buildImageResizeActions(undefined), []);
    assert.deepEqual(buildImageResizeActions(null), []);
  });

  it('preserves 300 MB Home/Status cache budget and LRU eviction', () => {
    assert.equal(MAX_SHARED_CACHE_BYTES, 300 * 1024 * 1024);
    assert.equal(isHomeCacheScope('status'), true);
    assert.equal(isHomeCacheScope('shared'), true);
    assert.equal(isHomeCacheScope('chat'), false);

    const evicted = selectEvictedMediaKeys({
      entries: [
        {
          key: 'old-img',
          scope: 'status',
          sizeBytes: 200 * 1024 * 1024,
          lastAccessedAt: 10,
          expiresAt: null,
        },
        {
          key: 'new-img',
          scope: 'status',
          sizeBytes: 90 * 1024 * 1024,
          lastAccessedAt: 20,
          expiresAt: null,
        },
      ],
      incomingBytes: 20 * 1024 * 1024,
      now: 100,
    });
    assert.deepEqual(evicted, ['old-img']);
  });
});
