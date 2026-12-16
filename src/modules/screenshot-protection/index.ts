import { useEffect, useId } from 'react';
import { Platform } from 'react-native';

import { getScreenshotProtectionNativeModule } from './native';

export const DEFAULT_SCREENSHOT_PROTECTION_TAG = 'default';

const desiredStateByTag = new Map<string, boolean>();
const opSeqByTag = new Map<string, number>();
let opQueue: Promise<void> = Promise.resolve();

function scheduleProtectionChange(tag: string, shouldEnable: boolean): Promise<void> {
  desiredStateByTag.set(tag, shouldEnable);
  const seq = (opSeqByTag.get(tag) ?? 0) + 1;
  opSeqByTag.set(tag, seq);

  const nextOp = opQueue.then(async () => {
    // Drop superseded transitions so stale queued async calls never leave
    // protection in an outdated state after rapid focus or screen changes.
    if (opSeqByTag.get(tag) !== seq) {
      return;
    }

    const native = getScreenshotProtectionNativeModule();
    if (!native) {
      if (!shouldEnable) {
        desiredStateByTag.delete(tag);
        opSeqByTag.delete(tag);
      }
      return;
    }

    try {
      if (shouldEnable) {
        await native.enable(tag);
      } else {
        await native.disable(tag);
      }
    } catch {
      // Ignore transient host activity transitions; subsequent focus/foreground
      // events resynchronize the active tag set with Android WindowManager.
    } finally {
      if (!shouldEnable && opSeqByTag.get(tag) === seq) {
        desiredStateByTag.delete(tag);
        opSeqByTag.delete(tag);
      }
    }
  });

  opQueue = nextOp.catch(() => {});
  return nextOp;
}

/**
 * Returns `true` when native Android FLAG_SECURE protection is available in the
 * current runtime build (`false` on iOS, Web, or runtimes without the local module).
 */
export function isScreenshotProtectionSupported(): boolean {
  return Platform.OS === 'android' && getScreenshotProtectionNativeModule() !== null;
}

/**
 * Enables Android `WindowManager.LayoutParams.FLAG_SECURE` for the given caller
 * tag (preventing screenshots, screen recording/sharing of protected content,
 * and masking the Android Recent Apps preview while at least one tag is active).
 * No-ops safely on iOS and Web.
 */
export function enableScreenshotProtection(
  tag: string = DEFAULT_SCREENSHOT_PROTECTION_TAG
): Promise<void> {
  return scheduleProtectionChange(tag, true);
}

/**
 * Releases the given caller tag and clears Android `FLAG_SECURE` once no other
 * protected screens or callers remain active. No-ops safely on iOS and Web.
 */
export function disableScreenshotProtection(
  tag: string = DEFAULT_SCREENSHOT_PROTECTION_TAG
): Promise<void> {
  return scheduleProtectionChange(tag, false);
}

/**
 * Queries whether screenshot protection is currently active natively.
 */
export async function isScreenshotProtectionActive(): Promise<boolean> {
  const native = getScreenshotProtectionNativeModule();
  if (!native) return false;
  try {
    return await native.isProtected();
  } catch {
    return false;
  }
}

/**
 * Enables native Android screenshot & Recent Apps preview protection while
 * `isEnabled` is `true`, and automatically releases this hook instance's tag on
 * blur (`isEnabled = false`) or unmount without disturbing other active screens.
 */
export function useScreenshotProtection(
  isEnabled: boolean,
  tag?: string
): void {
  const instanceId = useId();
  const resolvedTag = tag ?? `hook:${instanceId}`;

  useEffect(() => {
    if (!isEnabled) return;
    let active = true;

    void enableScreenshotProtection(resolvedTag).then(() => {
      // Defensive guard if cleanup happened while native promise was settling.
      if (!active && desiredStateByTag.get(resolvedTag) === true) {
        void disableScreenshotProtection(resolvedTag);
      }
    });

    return () => {
      active = false;
      void disableScreenshotProtection(resolvedTag);
    };
  }, [isEnabled, resolvedTag]);
}
