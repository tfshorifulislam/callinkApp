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
