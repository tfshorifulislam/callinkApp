import { Image, type ImageLoadEventData } from "expo-image";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ImageStyle, StyleProp } from "react-native";

import { isHomeCacheScope } from "@/services/cache/cache-budget";
import {
  getCachedMediaUri,
  registerCachedMediaFile,
  type CacheMediaScope,
} from "@/services/cache/offline-cache";

type ManagedRemoteImageProps = {
  cacheKey: string;
  url: string;
  scope: CacheMediaScope;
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
  const registeredKeyRef = useRef<string | null>(null);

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

  const localUri = localUriEntry?.key === cacheKey ? localUriEntry.uri : null;
  const effectiveLocalUri = preloadedLocalUri ?? localUri;
  const source = useMemo(
    () => ({
      uri: effectiveLocalUri ?? url,
      headers: effectiveLocalUri ? undefined : headers,
    }),
    [effectiveLocalUri, url, headers],
  );

  const handleLoad = useCallback(
    (event: ImageLoadEventData) => {
      onLoad?.(event);
      if (
        effectiveLocalUri ||
        registeredKeyRef.current === cacheKey ||
        !isHomeCacheScope(scope) ||
        !/^https?:\/\//i.test(url)
      ) {
        return;
      }
      registeredKeyRef.current = cacheKey;
      void Image.getCachePathAsync(url)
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
            url,
            expiresAt: expiresAt ?? null,
          });
        })
        .catch(() => {});
    },
    [cacheKey, effectiveLocalUri, expiresAt, onLoad, scope, url],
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
    />
  );
});
