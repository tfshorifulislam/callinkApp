export type SocketLike = {
  connected: boolean;
  on: (event: string, listener: (...args: unknown[]) => void) => unknown;
  off: (event: string, listener: (...args: unknown[]) => void) => unknown;
};

/**
 * Waits for a Socket.IO client instance to reach `connected === true`.
 * Resolves `true` immediately if already connected, or `false` on timeout.
 */
export function waitForSocketConnected(
  socket: SocketLike,
  timeoutMs = 8000
): Promise<boolean> {
  if (socket.connected) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
    };

    const onConnect = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(true);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(socket.connected);
    }, Math.max(0, timeoutMs));

    socket.on('connect', onConnect);

    // Guard against a synchronous connect between the initial check and listener registration.
    if (socket.connected && !settled) {
      settled = true;
      cleanup();
      resolve(true);
    }
  });
}

export type CachedSocketToken = {
  token: string;
  fetchedAt: number;
};

const SOCKET_TOKEN_FRESH_MS = 60_000;

/**
 * Provides a fresh Socket.IO auth token on every connect/reconnect attempt,
 * reusing a recently fetched token within the 60s window (well under the
 * backend's 2-minute socket JWT TTL).
 */
export function createSocketAuthProvider(
  fetchToken: () => Promise<string>,
  now: () => number = Date.now
) {
  let cached: CachedSocketToken | null = null;
  let inFlight: Promise<string> | null = null;

  return {
    seed(token: string) {
      cached = { token, fetchedAt: now() };
    },
    invalidate() {
      cached = null;
    },
    async getToken(): Promise<string> {
      if (cached && now() - cached.fetchedAt < SOCKET_TOKEN_FRESH_MS) {
        return cached.token;
      }
      if (!inFlight) {
        inFlight = fetchToken()
          .then((token) => {
            cached = { token, fetchedAt: now() };
            return token;
          })
          .finally(() => {
            inFlight = null;
          });
      }
      return inFlight;
    },
  };
}
