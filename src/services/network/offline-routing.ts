export interface OfflineScreenVisibilityInput {
  isOffline: boolean;
  pathname: string;
  activeTab?: string;
  hasViewingUser?: boolean;
}

/**
 * Only the Home / Status feed (`/` on the `status` tab with no viewed user)
 * remains accessible offline with cached content. Every other page or tab
 * displays the full-screen offline screen while offline.
 */
export function shouldShowFullScreenOffline({
  isOffline,
  pathname,
  activeTab = 'status',
  hasViewingUser = false,
}: OfflineScreenVisibilityInput): boolean {
  if (!isOffline) return false;
  if (pathname !== '/' && pathname !== '/index') return true;
  if (hasViewingUser) return true;
  return activeTab !== 'status';
}
