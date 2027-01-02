import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CallActionDeduplicator,
  parseIncomingCallPayload,
} from '../src/services/calls/call-action-helpers.ts';

describe('Incoming call payload parsing and action deduplication', () => {
  it('normalizes valid incoming call payloads and rejects missing callId', () => {
    assert.equal(parseIncomingCallPayload(null), null);
    assert.equal(parseIncomingCallPayload({ callerName: 'Alice' }), null);

    const parsed = parseIncomingCallPayload({
      callId: ' call-123 ',
      conversationId: ' conv-1 ',
      callType: 'video',
      isGroup: false,
      callerId: ' user-a ',
      callerName: ' Alice ',
      callerUsername: ' alice ',
      callerAvatarUrl: 'null',
      conversationName: '  ',
    });

    assert.deepEqual(parsed, {
      callId: 'call-123',
      conversationId: 'conv-1',
      callType: 'video',
      isGroup: false,
      callerId: 'user-a',
      callerName: 'Alice',
      callerUsername: 'alice',
      callerAvatarUrl: null,
      conversationName: null,
    });
  });

  it('defaults unknown callType and missing callerName safely', () => {
    const parsed = parseIncomingCallPayload({
      callId: 'call-456',
      callerName: '   ',
      callType: 'audio',
    });
    assert.equal(parsed?.callType, 'audio');
    assert.equal(parsed?.callerName, 'beeSky User');
  });

  it('deduplicates repeated native and Notifee press events within a bounded window', () => {
    const deduper = new CallActionDeduplicator(2);

    assert.equal(deduper.markAndCheckDuplicate('native:accept:c1'), false);
    assert.equal(deduper.markAndCheckDuplicate('native:accept:c1'), true);
    assert.equal(deduper.markAndCheckDuplicate('native:decline:c1'), false);

    // Adding a third key evicts the oldest ('native:accept:c1').
    assert.equal(deduper.markAndCheckDuplicate('native:accept:c2'), false);
    assert.equal(deduper.markAndCheckDuplicate('native:accept:c1'), false);
  });
});
