type RepostListener = (payload: {
  statusId: string;
  repostedByMe: boolean;
  repostCount: number;
}) => void;

const listeners = new Set<RepostListener>();

export function subscribeStatusRepostState(listener: RepostListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitStatusRepostState(
  statusId: string,
  repostedByMe: boolean,
  repostCount: number,
): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener({ statusId, repostedByMe, repostCount });
    } catch {
      // Listener errors must never disrupt repost state propagation.
    }
  }
}
