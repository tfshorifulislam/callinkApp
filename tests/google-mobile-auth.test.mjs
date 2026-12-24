import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  exchangeGoogleIdToken,
  MobileAuthExchangeError,
  parseRetryAfterMs,
} from '../src/services/auth/google-mobile-exchange.ts';

describe('Mobile Google ID-token exchange reliability', () => {
  it('succeeds on fresh login in a single request and returns user profile', async () => {
    let calls = 0;
    const result = await exchangeGoogleIdToken({
      apiBaseUrl: 'https://message-webapp-server.onrender.com/api',
      idToken: 'valid-google-id-token',
      sleep: async () => {},
      fetchImpl: async () => {
        calls += 1;
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              token: 'jwt-access-token',
              user: {
                id: 'u1',
                name: 'Test User',
                email: 'test@example.com',
                avatarUrl: null,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    assert.equal(calls, 1);
    assert.equal(result.accessToken, 'jwt-access-token');
    assert.equal(result.user?.id, 'u1');
  });

  it('retries once on temporary network error and reuses the same idToken', async () => {
    const seenTokens = [];
    const delays = [];

    const result = await exchangeGoogleIdToken({
      apiBaseUrl: 'https://message-webapp-server.onrender.com/api',
      idToken: 'same-id-token',
      sleep: async (ms) => {
        delays.push(ms);
      },
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? '{}'));
        seenTokens.push(parsed.idToken);
        if (seenTokens.length === 1) {
          throw new TypeError('Network request failed');
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              token: 'recovered-jwt',
              user: { id: 'u1', name: 'Test User' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    assert.deepEqual(seenTokens, ['same-id-token', 'same-id-token']);
    assert.deepEqual(delays, [1000]);
    assert.equal(result.accessToken, 'recovered-jwt');
  });

  it('retries once on 503 respecting Retry-After and succeeds', async () => {
    let calls = 0;
    const delays = [];

    const result = await exchangeGoogleIdToken({
      apiBaseUrl: 'https://message-webapp-server.onrender.com/api',
      idToken: 'valid-token',
      sleep: async (ms) => {
        delays.push(ms);
      },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              success: false,
              error: { code: 'UNAVAILABLE', message: 'Service starting' },
            }),
            {
              status: 503,
              headers: {
                'Content-Type': 'application/json',
                'Retry-After': '2',
              },
            }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: {
              token: 'jwt-after-503',
              user: { id: 'u1', name: 'Test User' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });

    assert.equal(calls, 2);
    assert.deepEqual(delays, [2000]);
    assert.equal(result.accessToken, 'jwt-after-503');
  });

  it('never retries invalid Google token (401/400/403)', async () => {
    for (const status of [400, 401, 403]) {
      let calls = 0;
      await assert.rejects(
        () =>
          exchangeGoogleIdToken({
            apiBaseUrl: 'https://message-webapp-server.onrender.com/api',
            idToken: 'bad-token',
            sleep: async () => {},
            fetchImpl: async () => {
              calls += 1;
              return new Response(
                JSON.stringify({
                  success: false,
                  error: { code: 'GOOGLE_AUTH_FAILED', message: 'Invalid token' },
                }),
                { status, headers: { 'Content-Type': 'application/json' } }
              );
            },
          }),
        (err) => err instanceof MobileAuthExchangeError && err.code === (status === 400 ? 'unknown' : 'invalid_session')
      );
      assert.equal(calls, 1);
    }
  });

  it('caps Retry-After delays safely', () => {
    assert.equal(parseRetryAfterMs('3'), 3000);
    assert.equal(parseRetryAfterMs('60'), 5000);
    assert.equal(parseRetryAfterMs('invalid'), null);
  });
});
