import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  FeedSessionController,
  appendFeedItems,
  replaceFeedItems,
} from '../src/services/api/feed-session.ts';

describe('FeedSessionController & feed refresh state transitions', () => {
  it('invalidates previous pagination cursor on refresh and blocks loadMore until refreshed page commits', () => {
    const controller = new FeedSessionController();

    // Initial first-page load succeeds and binds a session cursor.
    const initSeq = controller.beginFirstPageLoad(false);
    assert.equal(controller.markCursorBoundToSession(initSeq), true);
    assert.equal(controller.finishFirstPageLoad(initSeq), true);
    assert.equal(controller.canStartLoadMore(true, 'cursor-page-1'), true);

    // Start loadMore, then interrupt with a pull-to-refresh.
    const pendingMore = controller.beginLoadMore();
    const refreshSeq = controller.beginFirstPageLoad(true);

    // In-flight loadMore from before refresh cannot start a new loadMore or commit.
    assert.equal(controller.canStartLoadMore(true, 'cursor-page-1'), false);
    assert.equal(
      controller.canCommitLoadMore(pendingMore.feedSeq, pendingMore.moreSeq),
      false
    );
    assert.equal(controller.finishLoadMore(pendingMore.moreSeq), false);

    // Completing refresh binds the new session cursor cleanly.
    assert.equal(controller.canCommitFirstPage(refreshSeq), true);
    assert.equal(controller.markCursorBoundToSession(refreshSeq), true);
    assert.equal(controller.finishFirstPageLoad(refreshSeq), true);
    assert.equal(controller.canStartLoadMore(true, 'cursor-refresh-1'), true);
  });

  it('rejects stale refresh responses when a newer refresh request was issued', () => {
    const controller = new FeedSessionController();

    const seq1 = controller.beginFirstPageLoad(true);
    const seq2 = controller.beginFirstPageLoad(true);

    // Newer request completes first.
    assert.equal(controller.canCommitFirstPage(seq2), true);
    assert.equal(controller.markCursorBoundToSession(seq2), true);
    assert.equal(controller.finishFirstPageLoad(seq2), true);

    // Older slow request settles afterwards and must be ignored completely.
    assert.equal(controller.canCommitFirstPage(seq1), false);
    assert.equal(controller.markCursorBoundToSession(seq1), false);
    assert.equal(controller.finishFirstPageLoad(seq1), false);
  });

  it('replaces old results on refresh rather than appending and dedupes hidden items', () => {
    const hidden = new Set(['p2']);
    const oldFeed = [{ id: 'old-1' }, { id: 'p1' }, { id: 'old-2' }];
    const refreshedPage1 = [{ id: 'new-1' }, { id: 'p2' }, { id: 'p1' }, { id: 'new-1' }];

    const replaced = replaceFeedItems(refreshedPage1, hidden);
    assert.deepEqual(
      replaced.map((x) => x.id),
      ['new-1', 'p1']
    );
    assert.equal(
      replaced.some((x) => x.id === oldFeed[0].id),
      false
    );

    const page2 = appendFeedItems(
      replaced,
      [{ id: 'p1' }, { id: 'new-2' }, { id: 'p2' }],
      hidden
    );
    assert.deepEqual(
      page2.map((x) => x.id),
      ['new-1', 'p1', 'new-2']
    );
  });
});
