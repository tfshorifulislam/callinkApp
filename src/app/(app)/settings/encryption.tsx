import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { SettingsScreenShell } from "@/components/settings/SettingsLayout";
import { useTheme } from "@/hooks/use-theme";
import { useAuth } from "@/providers/auth-provider";
import { useE2ee } from "@/providers/e2ee-provider";
import { useGetContactsQuery } from "@/store/api/baseApi";
import type { PublicUser } from "@/types/chat";

function formatSafetyNumber(raw: string): string {
  const digits = raw.replace(/\s+/g, "");
  const groups = digits.match(/.{1,5}/g);
  return groups ? groups.join(" ") : raw;
}

export default function EncryptionSettingsScreen() {
  const theme = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? "";
  const {
    deviceId: currentDeviceId,
    devices,
    refreshDevices,
    revokeDevice,
    computeAllDeviceSafetyNumbers,
    verifyPeerDeviceIdentity,
  } = useE2ee();

  const { data: contactsData } = useGetContactsQuery(undefined, {
    skip: !userId,
  });
  const [contacts, setContacts] = useState<PublicUser[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [revokingDeviceId, setRevokingDeviceId] = useState<number | null>(null);
  const [selectedContact, setSelectedContact] = useState<PublicUser | null>(
    null,
  );
  const [deviceSafetyList, setDeviceSafetyList] = useState<
    Array<{
      deviceId: number;
      safetyNumber: string;
      identityKey: string;
      hasUnverifiedChange: boolean;
    }>
  >([]);
  const [safetyLoading, setSafetyLoading] = useState(false);

  useEffect(() => {
    void refreshDevices().catch(() => {});
  }, [userId, refreshDevices]);

  useEffect(() => {
    if (contactsData) setTimeout(() => setContacts(contactsData), 0);
  }, [contactsData]);

  const handleRefreshDevices = async () => {
    setDevicesLoading(true);
    try {
      await refreshDevices();
    } catch (err) {
      Alert.alert(
        "Refresh failed",
        err instanceof Error ? err.message : "Could not load linked devices.",
      );
    } finally {
      setDevicesLoading(false);
    }
  };

  const handleConfirmRevokeDevice = (targetId: number, label: string) => {
    const isSelf = targetId === currentDeviceId;
    Alert.alert(
      "Revoke Device",
      isSelf
        ? `Revoke "${label}" (this device)? A new encryption identity will be generated for this device.`
        : `Revoke "${label}"? It will no longer be able to decrypt new messages.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Revoke",
          style: "destructive",
          onPress: () => {
            setRevokingDeviceId(targetId);
            void revokeDevice(targetId)
              .catch((err) => {
                Alert.alert(
                  "Revocation failed",
                  err instanceof Error
                    ? err.message
                    : "Could not revoke device.",
                );
              })
              .finally(() => setRevokingDeviceId(null));
          },
        },
      ],
    );
  };

  const handleInspectSafetyNumber = async (contact: PublicUser) => {
    setSelectedContact(contact);
    setDeviceSafetyList([]);
    setSafetyLoading(true);
    try {
      const list = await computeAllDeviceSafetyNumbers(contact.id);
      setDeviceSafetyList(list);
    } catch {
      setDeviceSafetyList([]);
    } finally {
      setSafetyLoading(false);
    }
  };

  const seenContactIds = new Set<string>();
  const safetyContacts = (Array.isArray(contacts) ? contacts : []).filter(
    (c) => {
      if (!c?.id || seenContactIds.has(c.id)) return false;
      seenContactIds.add(c.id);
      return true;
    },
  );

  return (
    <SettingsScreenShell
      title="Encryption & Devices"
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh linked devices"
          disabled={devicesLoading}
          onPress={() => void handleRefreshDevices()}
          hitSlop={8}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <Text
            style={{
              color: theme.primary,
              fontSize: 14,
              fontWeight: "600",
            }}
          >
            {devicesLoading ? "Refreshing…" : "Refresh"}
          </Text>
        </Pressable>
      }
      contentContainerStyle={styles.body}
    >
      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Linked Devices
        </Text>

        {devices.length === 0 ? (
          <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
            No E2EE devices registered yet.
          </Text>
        ) : (
          <View style={styles.deviceList}>
            {devices.map((dev) => {
              const isCurrent = dev.deviceId === currentDeviceId;
              const busy = revokingDeviceId === dev.deviceId;
              return (
                <View
                  key={dev.id}
                  style={[
                    styles.deviceRow,
                    {
                      backgroundColor: theme.backgroundElement,
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <View style={styles.deviceInfo}>
                    <Text
                      numberOfLines={1}
                      style={[styles.deviceName, { color: theme.text }]}
                    >
                      {dev.deviceName}
                      {isCurrent ? " (This device)" : ""}
                    </Text>
                    <Text
                      numberOfLines={1}
                      style={{ color: theme.textSecondary, fontSize: 12 }}
                    >
                      ID {dev.deviceId} · Prekeys: {dev.availablePreKeys} ·{" "}
                      {dev.isRevoked
                        ? "Revoked"
                        : `Active (${new Date(dev.lastSeenAt).toLocaleDateString()})`}
                    </Text>
                  </View>
                  {!dev.isRevoked ? (
                    <Pressable
                      disabled={busy}
                      onPress={() =>
                        handleConfirmRevokeDevice(dev.deviceId, dev.deviceName)
                      }
                      style={({ pressed }) => [
                        styles.revokeBtn,
                        { borderColor: theme.error, opacity: busy ? 0.5 : 1 },
                        !busy && pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={{
                          color: theme.error,
                          fontSize: 12,
                          fontWeight: "600",
                        }}
                      >
                        {busy ? "Revoking…" : "Revoke"}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
      </View>

      <View style={styles.section}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Verify Safety Number
        </Text>
        {safetyContacts.length === 0 ? (
          <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
            No contacts available to verify safety numbers.
          </Text>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.contactChipsRow}
          >
            {safetyContacts.map((c) => {
              const selected = selectedContact?.id === c.id;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => void handleInspectSafetyNumber(c)}
                  style={({ pressed }) => [
                    styles.contactChip,
                    {
                      backgroundColor: selected
                        ? theme.primary
                        : theme.backgroundElement,
                      borderColor: selected
                        ? theme.primary
                        : theme.border,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={{
                      color: selected
                        ? theme.primaryForeground
                        : theme.text,
                      fontSize: 13,
                      fontWeight: "600",
                    }}
                  >
                    {c.name || c.username || "Unknown"}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {selectedContact ? (
          <View
            style={[
              styles.safetyBox,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}
          >
            <Text style={{ color: theme.text, fontSize: 13, fontWeight: "700" }}>
              Safety number with {selectedContact.name}
            </Text>
            {safetyLoading ? (
              <ActivityIndicator
                color={theme.primary}
                size="small"
                style={{ marginVertical: 6 }}
              />
            ) : deviceSafetyList.length > 0 ? (
              <View style={{ gap: 10 }}>
                {deviceSafetyList.map((entry) => (
                  <View key={entry.deviceId} style={{ gap: 4 }}>
                    <Text
                      style={{
                        color: entry.hasUnverifiedChange
                          ? theme.error
                          : theme.textSecondary,
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      Device #{entry.deviceId}
                      {entry.hasUnverifiedChange
                        ? " • Identity Key Changed (Unverified)"
                        : ""}
                    </Text>
                    <Text
                      selectable
                      style={[styles.safetyDigits, { color: theme.text }]}
                    >
                      {formatSafetyNumber(entry.safetyNumber)}
                    </Text>
                    {entry.hasUnverifiedChange ? (
                      <Pressable
                        onPress={() => {
                          if (!selectedContact) return;
                          void verifyPeerDeviceIdentity(
                            selectedContact.id,
                            entry.deviceId,
                            entry.identityKey
                          ).then(() => handleInspectSafetyNumber(selectedContact));
                        }}
                      >
                        <Text
                          style={{
                            color: theme.primary,
                            fontSize: 12,
                            fontWeight: "700",
                          }}
                        >
                          Verify & Trust New Key
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : (
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>
                No active E2EE identity key found for this contact.
              </Text>
            )}
          </View>
        ) : null}
      </View>
    </SettingsScreenShell>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 24,
    paddingHorizontal: 16,
    paddingTop: 18,
  },
  section: {
    gap: 12,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  emptyText: {
    fontSize: 13,
  },
  deviceList: {
    gap: 10,
  },
  deviceRow: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  deviceInfo: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  deviceName: {
    fontSize: 14,
    fontWeight: "600",
  },
  revokeBtn: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  contactChipsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  contactChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  safetyBox: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 6,
    padding: 14,
  },
  safetyDigits: {
    fontFamily: "monospace",
    fontSize: 13,
    letterSpacing: 0.8,
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.72,
  },
});
