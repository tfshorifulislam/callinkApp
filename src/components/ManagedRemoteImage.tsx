import { Image } from "expo-image";
import { useEffect, useState } from "react";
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
};

/**
 * Remote image that transparently uses the shared media cache when the file
 * is already stored locally, and downloads it into that cache in the
 * background after a successful online render. The displayed image is
 * identical either way.
 */
export function ManagedRemoteImage({
  cacheKey,
  url,
  scope,
  headers,
  style,
  contentFit = "cover",
  recyclingKey,
  expiresAt,
}: ManagedRemoteImageProps) {
  const [localUri, setLocalUri] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getCachedMediaUri(cacheKey).then((uri) => {
      if (!active) return;
      if (uri) {
        setLocalUri(uri);
        return;
      }
      if (/^https?:\/\//i.test(url)) {
        void cacheMediaFile({
          key: cacheKey,
          url,
          kind: "image",
          scope,
          headers,
          expiresAt: expiresAt ?? null,
        }).then((downloadedUri) => {
          if (active && downloadedUri) setLocalUri(downloadedUri);
        });
      }
    });
    return () => {
      active = false;
    };
    // headers are stable auth values for a given render cycle; the URL and
    // key identify the media being managed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey, scope, url, expiresAt]);

  return (
    <Image
      source={{
        uri: localUri ?? url,
        headers: localUri ? undefined : headers,
      }}
      style={style}
      contentFit={contentFit}
      recyclingKey={recyclingKey ?? cacheKey}
    />
  );
}
