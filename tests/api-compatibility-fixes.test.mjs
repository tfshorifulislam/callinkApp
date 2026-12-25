import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

describe('Mobile <-> Backend API compatibility fixes', () => {
  it('createVideoStatus reads createdRes.data directly as StatusItem', () => {
    const src = readSource('src/services/api/statuses.api.ts');
    const videoSection = src.slice(src.indexOf('export async function createVideoStatus'));
    const audioIndex = videoSection.indexOf('export async function createAudioStatus');
    const createVideoBody = videoSection.slice(0, audioIndex);

    assert.match(
      createVideoBody,
      /apiRequest<DataResponse<StatusItem>>\(\s*'\/statuses\/video'/,
      'createVideoStatus should type /statuses/video response as DataResponse<StatusItem>'
    );
    assert.ok(
      !createVideoBody.includes('createdRes.data.status'),
      'createVideoStatus must not access createdRes.data.status'
    );
    assert.match(
      createVideoBody,
      /recordPostCreated\(createdRes\.data\.userId,\s*createdRes\.data\.id\)/,
      'createVideoStatus should pass createdRes.data.userId and createdRes.data.id to recordPostCreated'
    );
    assert.match(
      createVideoBody,
      /return createdRes\.data;/,
      'createVideoStatus should return createdRes.data directly'
    );
  });

  it('comment replies pagination defaults and modal limit are <= 10', () => {
    const commentsApi = readSource('src/services/api/comments.api.ts');
    assert.match(
      commentsApi,
      /export async function getPostCommentReplies\(\s*postId: string,\s*commentId: string,\s*page = 1,\s*limit = 10\s*\)/
    );

    const commentsModal = readSource('src/components/home/PostCommentsModal.tsx');
    assert.match(commentsModal, /const REPLIES_LIMIT = 10;/);
  });

  it('wallet transactions and deposit history limits are <= 10', () => {
    const walletApi = readSource('src/services/api/wallet.api.ts');
    const txSection = walletApi.slice(
      walletApi.indexOf('export async function getWalletTransactions'),
      walletApi.indexOf('export async function submitWithdrawal')
    );
    assert.match(txSection, /limit:\s*params\?\.limit \?\? 10/);

    const depositSection = walletApi.slice(
      walletApi.indexOf('export async function getDepositRequests'),
      walletApi.indexOf('export async function getDepositRequestById')
    );
    assert.match(depositSection, /limit:\s*params\?\.limit \?\? 10/);

    const walletTxScreen = readSource('src/app/(app)/wallet-transactions.tsx');
    assert.match(walletTxScreen, /const PAGE_LIMIT = 10;/);

    const depositHistoryScreen = readSource('src/app/(app)/deposit-history.tsx');
    assert.match(depositHistoryScreen, /const PAGE_LIMIT = 10;/);
  });

  it('verification payment history request limit is <= 10', () => {
    const verificationScreen = readSource('src/app/(app)/verification-payment.tsx');
    assert.match(
      verificationScreen,
      /getVerificationPaymentRequests\(\{\s*page:\s*1,\s*limit:\s*10\s*\}\)/
    );
  });

  it('call history pagination limit is <= 10', () => {
    const callsApi = readSource('src/services/api/calls.api.ts');
    assert.match(callsApi, /limit:\s*params\.limit \?\? 10/);

    const callHistoryModal = readSource('src/components/message/chat/CallHistoryModal.tsx');
    assert.match(
      callHistoryModal,
      /listConversationCalls\(conversationId,\s*\{\s*page:\s*nextPage,\s*limit:\s*10,?\s*\}\)/
    );
  });
});
