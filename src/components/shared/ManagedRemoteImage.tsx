import {
  Image,
  type ImageErrorEventData,
  type ImageLoadEventData,
} from "expo-image";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ImageStyle, StyleProp } from "react-native";

import { getStatusById } from "@/services/api/statuses.api";
import { isHomeCacheScope } from "@/services/cache/cache-budget";
import {
  getCachedMediaUri,
  getCachedMediaUriSync,
  registerCachedMediaFile,
  type CacheMediaScope,
} from "@/services/cache/offline-cache";
import {
  canAttemptMediaLoad,
  clearMediaLoadFailure,
  isWorkerMediaUrlExpired,
  logMediaRequestDiag,
  recordMediaLoadFailure,
  requestStatusMediaRefresh,
  resolveSessionStableMediaUri,
  resolveStableRemoteMediaUri,
  stripMediaUrlToken,
} from "@/services/media/status-media-urls";

type ManagedRemoteImageProps = {
  cacheKey: string;
  url: string;
  scope: CacheMediaScope;
  statusId?: string;
  headers?: Record<string, string>;
  style?: StyleProp<ImageStyle>;
  contentFit?: "cover" | "contain" | "fill";
  recyclingKey?: string;
  expiresAt?: number | null;
  preloadedLocalUri?: string | null;
  onLoad?: (event: ImageLoadEventData) => void;
};

/**
 * Remote image that uses the shared media cache when already stored locally
 * and reuses expo-image's disk cache entry after load instead of issuing a
 * duplicate network download.
 */
export const ManagedRemoteImage = memo(function ManagedRemoteImage({
  cacheKey,
  url,
  scope,
  statusId,
  headers,
  style,
  contentFit = "cover",
  recyclingKey,
  expiresAt,
  preloadedLocalUri,
  onLoad,
}: ManagedRemoteImageProps) {
  const [localUriEntry, setLocalUriEntry] = useState<{
    key: string;
    uri: string;
  } | null>(null);
  const [refreshedRemoteUrl, setRefreshedRemoteUrl] = useState<{
    forKey: string;
    url: string;
  } | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [pinnedRemoteUrl, setPinnedRemoteUrl] = useState<string>(
    () => resolveSessionStableMediaUri(url) ?? url,
  );
  const registeredKeyRef = useRef<string | null>(null);

  const resolvedStatusId =
    statusId ??
    (cacheKey.startsWith("status-image:")
      ? cacheKey.slice("status-image:".length)
      : undefined);

  useEffect(() => {
    if (preloadedLocalUri) return;
    let active = true;
    void getCachedMediaUri(cacheKey).then((uri) => {
      if (!active || !uri) return;
      registeredKeyRef.current = cacheKey;
      setLocalUriEntry({ key: cacheKey, uri });
    });
    return () => {
      active = false;
    };
  }, [cacheKey, preloadedLocalUri]);

  const syncLocalUri =
    !preloadedLocalUri && localUriEntry?.key !== cacheKey
      ? getCachedMediaUriSync(cacheKey)
      : null;
  const effectiveLocalUri =
    preloadedLocalUri ??
    (localUriEntry?.key === cacheKey ? localUriEntry.uri : syncLocalUri);
  const rawIncomingUrl =
    refreshedRemoteUrl?.forKey === cacheKey ? refreshedRemoteUrl.url : url;
  const incomingRemoteUrl =
    resolveSessionStableMediaUri(rawIncomingUrl) ?? rawIncomingUrl;
  const activeRemoteUrl =
    resolveStableRemoteMediaUri(pinnedRemoteUrl, incomingRemoteUrl) ??
    incomingRemoteUrl;
  if (activeRemoteUrl !== pinnedRemoteUrl) {
    setPinnedRemoteUrl(activeRemoteUrl);
  }
  const isBlockedOrExpired =
    !effectiveLocalUri &&
    (failedUrl === activeRemoteUrl || !canAttemptMediaLoad(activeRemoteUrl));
  const stableImageCacheKey = useMemo(
    () =>
      /^https?:\/\//i.test(activeRemoteUrl)
        ? stripMediaUrlToken(activeRemoteUrl)
        : activeRemoteUrl,
    [activeRemoteUrl],
  );

  useEffect(() => {
    if (
      effectiveLocalUri ||
      !resolvedStatusId ||
      scope !== "status" ||
      !isWorkerMediaUrlExpired(activeRemoteUrl)
    ) {
      return;
    }
    let active = true;
    void requestStatusMediaRefresh(resolvedStatusId, getStatusById).then(
      (fresh) => {
        if (!active || !fresh?.imageUrl) return;
        if (!isWorkerMediaUrlExpired(fresh.imageUrl)) {
          setRefreshedRemoteUrl({ forKey: cacheKey, url: fresh.imageUrl });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [
    activeRemoteUrl,
    cacheKey,
    effectiveLocalUri,
    resolvedStatusId,
    scope,
  ]);

  const loggedRemoteRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !effectiveLocalUri &&
      !isBlockedOrExpired &&
      /^https?:\/\//i.test(activeRemoteUrl) &&
      loggedRemoteRef.current !== activeRemoteUrl
    ) {
      loggedRemoteRef.current = activeRemoteUrl;
      logMediaRequestDiag({
        component: "ManagedRemoteImage:image",
        url: activeRemoteUrl,
        requestType: "GET",
        reason: scope === "status" ? "render_status_image" : "render_image",
        statusId: resolvedStatusId,
      });
    }
  }, [
    activeRemoteUrl,
    effectiveLocalUri,
    isBlockedOrExpired,
    resolvedStatusId,
    scope,
  ]);

  const source = useMemo(() => {
    if (effectiveLocalUri) {
      return { uri: effectiveLocalUri };
    }
    if (isBlockedOrExpired) {
      return undefined;
    }
    return {
      uri: activeRemoteUrl,
      cacheKey: stableImageCacheKey,
      headers,
    };
  }, [
    activeRemoteUrl,
    effectiveLocalUri,
    headers,
    isBlockedOrExpired,
    stableImageCacheKey,
  ]);

  const handleLoad = useCallback(
    (event: ImageLoadEventData) => {
      clearMediaLoadFailure(activeRemoteUrl);
      onLoad?.(event);
      if (
        effectiveLocalUri ||
        registeredKeyRef.current === cacheKey ||
        !isHomeCacheScope(scope) ||
        !/^https?:\/\//i.test(activeRemoteUrl)
      ) {
        return;
      }
      registeredKeyRef.current = cacheKey;
      void Image.getCachePathAsync(stableImageCacheKey)
        .then((diskPath) => {
          if (!diskPath) return;
          const fileUri = diskPath.startsWith("file://")
            ? diskPath
            : `file://${diskPath}`;
          return registerCachedMediaFile({
            key: cacheKey,
            localUri: fileUri,
            kind: "image",
            scope,
            url: activeRemoteUrl,
            expiresAt: expiresAt ?? null,
          });
        })
        .catch(() => {});
    },
    [
      activeRemoteUrl,
      cacheKey,
      effectiveLocalUri,
      expiresAt,
      onLoad,
      scope,
      stableImageCacheKey,
    ],
  );

  const handleError = useCallback(
    (event: ImageErrorEventData) => {
      if (effectiveLocalUri) return;
      const decision = recordMediaLoadFailure(activeRemoteUrl, event.error);
      setFailedUrl(activeRemoteUrl);
      if (
        decision.kind === "auth_expired" &&
        resolvedStatusId &&
        scope === "status"
      ) {
        void requestStatusMediaRefresh(resolvedStatusId, getStatusById).then(
          (fresh) => {
            if (fresh?.imageUrl && !isWorkerMediaUrlExpired(fresh.imageUrl)) {
              setFailedUrl(null);
              setRefreshedRemoteUrl({ forKey: cacheKey, url: fresh.imageUrl });
            }
          },
        );
      }
    },
    [activeRemoteUrl, cacheKey, effectiveLocalUri, resolvedStatusId, scope],
  );

  return (
    <Image
      source={source}
      style={style}
      contentFit={contentFit}
      cachePolicy="memory-disk"
      transition={0}
      recyclingKey={recyclingKey ?? cacheKey}
      onLoad={handleLoad}
      onError={handleError}
    />
  );
});
