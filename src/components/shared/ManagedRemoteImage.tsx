import { Image, type ImageLoadEventData } from "expo-image";
import { memo, useEffect, useMemo, useState } from "react";
import type { StyleProp, ImageStyle } from "react-native";

import {
  cacheMediaFile,
  getCachedMediaUri,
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
 * Remote image that transparently uses the shared media cache when the file
 * is already stored locally, and downloads it into that cache in the
 * background after a successful online render. The displayed image is
 * identical either way.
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
  const [localUri, setLocalUri] = useState<string | null>(null);

  useEffect(() => {
    if (preloadedLocalUri) return;
    let active = true;
    void getCachedMediaUri(cacheKey).then((uri) => {
      if (!active) return;
      if (uri) {
        setLocalUri(uri);
        return;
      }
      if (/^https?:\/\//i.test(url)) {
        // Warm offline file cache in the background without swapping the active
        // <Image> source mid-scroll (avoids redundant re-decode/flash).
        void cacheMediaFile({
          key: cacheKey,
          url,
          kind: "image",
          scope,
          headers,
          expiresAt: expiresAt ?? null,
        });
      }
    });
    return () => {
      active = false;
    };
    // headers are stable auth values for a given render cycle; the URL and
    // key identify the media being managed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, scope, url, expiresAt, preloadedLocalUri]);

  const effectiveLocalUri = preloadedLocalUri ?? localUri;
  const source = useMemo(
    () => ({
      uri: effectiveLocalUri ?? url,
      headers: effectiveLocalUri ? undefined : headers,
    }),
    [effectiveLocalUri, url, headers]
  );

  return (
    <Image
      source={source}
      style={style}
      contentFit={contentFit}
      cachePolicy="memory-disk"
      transition={0}
      recyclingKey={recyclingKey ?? cacheKey}
      onLoad={onLoad}
    />
  );
});
