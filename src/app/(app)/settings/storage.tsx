import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";

import { SettingsScreenShell } from "@/components/settings/SettingsLayout";
import { Brand } from "@/constants/brand";
import { useTheme } from "@/hooks/use-theme";
import {
  MAX_SHARED_CACHE_BYTES,
  clearAllAppCaches,
  getCacheDiagnostics,
} from "@/services/cache/offline-cache";

function formatCacheMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  const rounded =
    mb >= 100 ? String(Math.round(mb)) : String(Math.round(mb * 10) / 10);
  return `${rounded} MB`;
}

export default function StorageSettingsScreen() {
  const theme = useTheme();
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [cacheCapacityBytes, setCacheCapacityBytes] = useState(
    MAX_SHARED_CACHE_BYTES,
  );
  const [clearingCache, setClearingCache] = useState(false);

  const refreshCacheUsage = useCallback(async () => {
    try {
      const diagnostics = await getCacheDiagnostics();
      setCacheBytes(diagnostics.totalCacheSizeBytes);
      setCacheCapacityBytes(diagnostics.maxCacheSizeBytes);
    } catch {
      // Keep the last known usage; the next mount retries.
    }
  }, []);

  useEffect(() => {
    void getCacheDiagnostics()
      .then((diagnostics) => {
        setCacheBytes(diagnostics.totalCacheSizeBytes);
        setCacheCapacityBytes(diagnostics.maxCacheSizeBytes);
      })
      .catch(() => {});
  }, []);

  const cachePercent =
    cacheBytes === null || cacheCapacityBytes <= 0
      ? 0
      : Math.min(100, Math.max(0, (cacheBytes / cacheCapacityBytes) * 100));

  const handleClearCache = () => {
    if (clearingCache) return;
    Alert.alert(
      "Clear cache?",
      "All offline cached data (messages, media, and profiles) will be deleted. Your account, login, and settings are not affected. Cached content will download again when needed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Clear Cache",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setClearingCache(true);
              try {
                await clearAllAppCaches();
              } catch (err) {
                Alert.alert(
                  "Clear cache failed",
                  err instanceof Error
                    ? err.message
                    : "Some cached data could not be cleared.",
                );
              } finally {
                setClearingCache(false);
                await refreshCacheUsage();
              }
            })();
          },
        },
      ],
    );
  };

  return (
    <SettingsScreenShell
      title="Storage & Cache"
      contentContainerStyle={styles.body}
    >
      <View
        style={[
          styles.storageCard,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
          },
        ]}
      >
        <View style={styles.storageRow}>
          <Text style={[styles.storageLabel, { color: theme.text }]}>
            Cache usage
          </Text>
          <Text style={[styles.storageValue, { color: theme.textSecondary }]}>
            {cacheBytes === null
              ? "…"
              : `${formatCacheMb(cacheBytes)} / ${formatCacheMb(cacheCapacityBytes)}`}
          </Text>
        </View>
        <View style={[styles.storageTrack, { backgroundColor: theme.border }]}>
          <View
            style={[
              styles.storageFill,
              {
                width: `${cachePercent}%`,
                backgroundColor: Brand.colors.primary,
              },
            ]}
          />
        </View>
        <Pressable
          disabled={clearingCache}
          onPress={handleClearCache}
          style={({ pressed }) => [
            styles.clearCacheBtn,
            { borderColor: theme.error, opacity: clearingCache ? 0.6 : 1 },
            !clearingCache && pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.clearCacheText, { color: theme.error }]}>
            {clearingCache ? "Clearing…" : "Clear Cache"}
          </Text>
        </Pressable>
      </View>
    </SettingsScreenShell>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 16,
    paddingTop: 18,
  },
  storageCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 12,
    padding: 16,
  },
  storageRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  storageLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
  storageValue: {
    fontSize: 13,
    fontVariant: ["tabular-nums"],
    fontWeight: "600",
  },
  storageTrack: {
    borderRadius: 999,
    height: 8,
    overflow: "hidden",
  },
  storageFill: {
    height: "100%",
  },
  clearCacheBtn: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 11,
  },
  clearCacheText: {
    fontSize: 14,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.72,
  },
});
