import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ToastIdentityResolver } from '../src/components/shared/notifications/foreground-toast-helpers.ts';

describe('ToastIdentityResolver', () => {
  it('fetches conversation when offline conversation cache is empty and resolves sender avatar', async () => {
    const resolver = new ToastIdentityResolver();
    let getConvCalls = 0;

    const deps = {
      loadCachedConversations: async () => [],
      getConversation: async (conversationId) => {
        getConvCalls += 1;
        return {
          id: conversationId,
          type: 'private',
          name: 'Alice',
          avatar: null,
          participant: {
            id: 'user-alice',
            name: 'Alice',
            username: 'alice',
            avatarUrl: 'https://cdn.example.com/alice.jpg',
          },
        };
      },
      getConversationParticipants: async () => [],
    };

    const first = await resolver.resolve(
      {
        currentUserId: 'user-me',
        conversationId: 'conv-1',
        senderId: 'user-alice',
      },
      deps
    );

    assert.deepEqual(first, {
      title: 'Alice',
      avatarUrl: 'https://cdn.example.com/alice.jpg',
    });
    assert.equal(getConvCalls, 1);

    // Second message in same conversation uses in-memory cache
    const second = await resolver.resolve(
      {
        currentUserId: 'user-me',
        conversationId: 'conv-1',
        senderId: 'user-alice',
      },
      deps
    );
    assert.deepEqual(second, first);
    assert.equal(getConvCalls, 1);
  });

  it('resolves group sender avatar from conversation participants', async () => {
    const resolver = new ToastIdentityResolver();

    const result = await resolver.resolve(
      {
        currentUserId: 'user-me',
        conversationId: 'group-1',
        senderId: 'user-bob',
      },
      {
        loadCachedConversations: async () => [
          {
            id: 'group-1',
            type: 'group',
            name: 'Design Team',
            avatar: 'https://cdn.example.com/group.jpg',
            participant: null,
          },
        ],
        getConversation: async () => {
          throw new Error('should not be called');
        },
        getConversationParticipants: async () => [
          {
            id: 'user-bob',
            name: 'Bob',
            username: 'bob',
            avatarUrl: 'https://cdn.example.com/bob.jpg',
            role: 'member',
          },
        ],
      }
    );

    assert.deepEqual(result, {
      title: 'Design Team',
      avatarUrl: 'https://cdn.example.com/bob.jpg',
    });
  });

  it('falls back to null avatarUrl and sender/chat title when no avatar exists or fetch fails', async () => {
    const resolver = new ToastIdentityResolver();

    const noAvatar = await resolver.resolve(
      {
        currentUserId: 'user-me',
        conversationId: 'conv-2',
        senderId: 'user-charlie',
      },
      {
        loadCachedConversations: async () => [],
        getConversation: async () => ({
          id: 'conv-2',
          type: 'private',
          name: 'Charlie',
          avatar: null,
          participant: {
            id: 'user-charlie',
            name: 'Charlie',
            username: 'charlie',
            avatarUrl: null,
          },
        }),
        getConversationParticipants: async () => [],
      }
    );
    assert.deepEqual(noAvatar, { title: 'Charlie', avatarUrl: null });

    const failedFetch = await resolver.resolve(
      {
        currentUserId: 'user-me',
        conversationId: 'conv-missing',
        senderId: 'user-unknown',
      },
      {
        loadCachedConversations: async () => [],
        getConversation: async () => {
          throw new Error('network error');
        },
        getConversationParticipants: async () => [],
      }
    );
    assert.deepEqual(failedFetch, { title: 'New message', avatarUrl: null });
  });
});
