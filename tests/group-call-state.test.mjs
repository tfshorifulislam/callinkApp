import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildGroupCallJoinPayload,
  isCurrentGroupCall,
  removeActiveGroupCall,
  upsertActiveGroupCall,
} from '../src/services/calls/group-call-state.ts';

const summary = {
  callId: 'call-1',
  conversationId: 'conv-1',
  conversationName: 'Engineering',
  roomName: 'room-1',
  callerId: 'user-a',
  callType: 'audio',
  startedAt: '2027-01-02T10:00:00.000Z',
  participantCount: 1,
  participants: [],
};

describe('Group call summary state', () => {
  it('builds join payload from the backend callId field', () => {
    assert.deepEqual(buildGroupCallJoinPayload(summary), {
      callId: 'call-1',
      conversationId: 'conv-1',
    });
  });

  it('matches the active call by callId and ignores legacy id-only summaries', () => {
    assert.equal(isCurrentGroupCall(summary, 'call-1'), true);
    assert.equal(isCurrentGroupCall(summary, 'call-2'), false);
    assert.equal(isCurrentGroupCall({ id: 'call-1' }, 'call-1'), false);
  });

  it('clears ended calls from the active call map', () => {
    const withCall = upsertActiveGroupCall({}, summary);
    assert.equal(withCall['conv-1'].callId, 'call-1');

    const ended = removeActiveGroupCall(withCall, 'conv-1');
    assert.deepEqual(ended, {});
    assert.equal(removeActiveGroupCall(ended, 'conv-1'), ended);
  });
});
