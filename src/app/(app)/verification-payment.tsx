import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useRouter } from "expo-router";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronRight,
  Clock,
  Copy,
  Info,
  Smartphone,
} from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { DetailPageSkeleton } from "@/components/shared/SkeletonLayouts";
import { useTheme } from "@/hooks/use-theme";
import { ApiError } from "@/services/api/client";
import {
  createVerificationPaymentRequest,
  getVerificationPaymentMethods,
  getVerificationPaymentRequests,
  type VerificationPaymentRequest,
} from "@/services/api/subscription.api";
import {
  formatBdtFromPoisha,
  formatWalletDateTime,
} from "@/services/api/wallet-format";
import type { DepositPaymentMethodInfo } from "@/services/api/wallet.api";

type Step = "methods" | "details" | "success";

const VERIFICATION_AMOUNT_BDT = 150;
const VERIFICATION_AMOUNT_POISHA = VERIFICATION_AMOUNT_BDT * 100;

function normalizeTrxId(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

function fallbackInstructions(label: string): string[] {
  return [
    `1. Open your ${label} app`,
    '2. Tap "Send Money"',
    "3. Enter the receiver number shown above",
    `4. Send exactly ৳${VERIFICATION_AMOUNT_BDT}`,
    "5. Complete the transaction",
    "6. Copy the transaction ID (TrxID)",
    "7. Return to Callink",
    "8. Enter the transaction ID below and submit your payment.",
    "Important: Send the money first, then submit this form.",
  ];
}

export default function VerificationPaymentScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [step, setStep] = useState<Step>("methods");
  const [methods, setMethods] = useState<DepositPaymentMethodInfo[]>([]);
  const [selected, setSelected] = useState<DepositPaymentMethodInfo | null>(
    null,
  );
  const [history, setHistory] = useState<VerificationPaymentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [trxIdText, setTrxIdText] = useState("");
  const [trxError, setTrxError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submitted, setSubmitted] = useState<VerificationPaymentRequest | null>(
    null,
  );
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const [methodsResult, historyResult] = await Promise.allSettled([
      getVerificationPaymentMethods(),
      getVerificationPaymentRequests({ page: 1, limit: 20 }),
    ]);

    if (historyResult.status === "fulfilled") {
      setHistory(historyResult.value.items);
    }

    if (methodsResult.status === "fulfilled") {
      setMethods(methodsResult.value);
      setLoadError(null);
    } else {
      const err: unknown = methodsResult.reason;
      const message =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Check your connection and try again.";
      setLoadError(message || "Check your connection and try again.");
    }

    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (step === "methods") {
        void load();
      }
    }, [load, step]),
  );

  const handleBack = useCallback(() => {
    if (step === "details") {
      setSelected(null);
      setTrxError(null);
      setStep("methods");
      return;
    }
    router.back();
  }, [router, step]);

  const handleSelectMethod = useCallback((method: DepositPaymentMethodInfo) => {
    setSelected(method);
    setCopied(false);
    setStep("details");
  }, []);

  const handleCopyNumber = useCallback(async () => {
    if (!selected) return;
    try {
      await Clipboard.setStringAsync(selected.receiverNumber);
      setCopied(true);
      if (copiedTimeoutRef.current) clearTimeout(copiedTimeoutRef.current);
      copiedTimeoutRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      Alert.alert("Could not copy", "Please copy the number manually.");
    }
  }, [selected]);

  const validateTrxId = useCallback((text: string): string | null => {
    const normalized = normalizeTrxId(text);
    if (!normalized) return "Transaction ID is required";
    if (!/^[A-Z0-9-]{6,64}$/.test(normalized)) {
      return "Enter a valid transaction ID";
    }
    return null;
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!selected || submitting) return;
    const nextTrxError = validateTrxId(trxIdText);
    setTrxError(nextTrxError);
    if (nextTrxError) return;

    setSubmitting(true);
    try {
      const created = await createVerificationPaymentRequest({
        paymentMethod: selected.paymentMethod,
        transactionId: normalizeTrxId(trxIdText),
      });
      setSubmitted(created);
      setStep("success");
    } catch (err) {
      if (err instanceof ApiError) {
        if (
          err.code === "DUPLICATE_TRANSACTION_ID" ||
          err.code === "INVALID_TRANSACTION_ID"
        ) {
          setTrxError(err.message);
        } else if (err.code === "PAYMENT_METHOD_UNAVAILABLE") {
          Alert.alert("Temporarily unavailable", err.message);
          setSelected(null);
          setStep("methods");
          void load();
        } else {
          Alert.alert("Could not submit payment", err.message);
        }
      } else {
        Alert.alert(
          "Could not submit payment",
          "Please check your connection and try again.",
        );
      }
    } finally {
      setSubmitting(false);
    }
  }, [selected, submitting, trxIdText, validateTrxId, load]);

  const renderHeader = () => (
    <View style={styles.header}>
      <Pressable
        accessibilityLabel="Go back"
        hitSlop={8}
        onPress={handleBack}
        style={[
          styles.backButton,
          {
            backgroundColor: theme.backgroundElement,
            borderColor: theme.border,
          },
        ]}
      >
        <ArrowLeft size={18} color={theme.text} />
      </Pressable>
      <Text style={[styles.title, { color: theme.text }]}>
        Verify Your Profile
      </Text>
    </View>
  );

  const renderStatusChip = (request: VerificationPaymentRequest) => {
    if (request.status === "approved") {
      return (
        <View style={[styles.statusChip, { backgroundColor: theme.primary }]}>
          <Text
            style={[styles.statusChipText, { color: theme.primaryForeground }]}
          >
            Approved
          </Text>
        </View>
      );
    }
    if (request.status === "rejected") {
      return (
        <View
          style={[
            styles.statusChip,
            styles.statusChipRejected,
            { borderColor: theme.error },
          ]}
        >
          <Text style={[styles.statusChipText, { color: theme.error }]}>
            Rejected
          </Text>
        </View>
      );
    }
    return (
      <View style={[styles.statusChip, { backgroundColor: theme.brandSoft }]}>
        <Clock size={12} color={theme.text} />
        <Text style={[styles.statusChipText, { color: theme.text }]}>
          Pending
        </Text>
      </View>
    );
  };

  const renderMethodsStep = () => {
    if (loading && methods.length === 0) {
      return <DetailPageSkeleton sections={2} />;
    }

    if (loadError && methods.length === 0) {
      return (
        <View style={styles.centered}>
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            Couldn&apos;t load payment methods
          </Text>
          <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
            {loadError}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading payment methods"
            onPress={() => {
              setLoading(true);
              void load();
            }}
            style={[styles.retryButton, { borderColor: theme.border }]}
          >
            <Text style={[styles.retryText, { color: theme.text }]}>Retry</Text>
          </Pressable>
        </View>
      );
    }

    return (
      <ScrollView contentContainerStyle={styles.content}>
        <View
          style={[
            styles.priceCard,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.primary,
            },
          ]}
        >
          <Text style={[styles.priceLabel, { color: theme.textSecondary }]}>
            Verified Profile
          </Text>
          <Text style={[styles.priceAmount, { color: theme.text }]}>
            ৳{VERIFICATION_AMOUNT_BDT}
            <Text style={[styles.pricePeriod, { color: theme.textSecondary }]}>
              {" "}
              / 30 Days
            </Text>
          </Text>
          <Text style={[styles.priceSub, { color: theme.textSecondary }]}>
            One-time payment per 30-day period. Your verified badge activates
            after the payment is confirmed.
          </Text>
        </View>

        <Text style={[styles.heading, { color: theme.text }]}>
          Choose payment method
        </Text>
        <Text style={[styles.subHeading, { color: theme.textSecondary }]}>
          Send ৳{VERIFICATION_AMOUNT_BDT} with bKash or Nagad, then submit the
          transaction ID for verification.
        </Text>

        {methods.length === 0 ? (
          <View
            style={[
              styles.unavailableCard,
              {
                backgroundColor: theme.backgroundElement,
                borderColor: theme.border,
              },
            ]}
          >
            <Info size={26} color={theme.textSecondary} />
            <Text style={[styles.unavailableTitle, { color: theme.text }]}>
              Payment methods are temporarily unavailable
            </Text>
            <Text
              style={[styles.unavailableSub, { color: theme.textSecondary }]}
            >
              bKash and Nagad verification payments are not available right now.
              Please check back later.
            </Text>
          </View>
        ) : (
          methods.map((method) => (
            <Pressable
              key={method.paymentMethod}
              accessibilityRole="button"
              accessibilityLabel={`Pay with ${method.label}`}
              onPress={() => handleSelectMethod(method)}
              style={({ pressed }) => [
                styles.methodCard,
                {
                  backgroundColor: theme.backgroundElement,
                  borderColor: theme.border,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <View
                style={[
                  styles.methodIconWrap,
                  { backgroundColor: theme.brandSoft },
                ]}
              >
                <Smartphone size={22} color={theme.primary} />
              </View>
              <View style={styles.methodTextWrap}>
                <Text style={[styles.methodLabel, { color: theme.text }]}>
                  {method.label}
                </Text>
                <Text
                  style={[styles.methodSub, { color: theme.textSecondary }]}
                >
                  {method.accountType === "personal"
                    ? "Personal account"
                    : "Send Money"}
                </Text>
              </View>
              <ChevronRight size={20} color={theme.textSecondary} />
            </Pressable>
          ))
        )}

        {history.length > 0 ? (
          <>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Payment history
            </Text>
            {history.map((item) => (
              <View
                key={item.id}
                style={[
                  styles.historyCard,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                ]}
              >
                <View style={styles.historyTopRow}>
                  <Text style={[styles.historyAmount, { color: theme.text }]}>
                    {formatBdtFromPoisha(item.amountPoisha)}
                  </Text>
                  {renderStatusChip(item)}
                </View>
                <Text
                  style={[styles.historyMeta, { color: theme.textSecondary }]}
                >
                  {item.paymentMethod === "bkash" ? "bKash" : "Nagad"} · TrxID{" "}
                  {item.transactionId} · {formatWalletDateTime(item.createdAt)}
                </Text>
                {item.status === "rejected" && item.rejectionReason ? (
                  <Text style={[styles.historyMeta, { color: theme.error }]}>
                    Reason: {item.rejectionReason}
                  </Text>
                ) : null}
              </View>
            ))}
          </>
        ) : null}
      </ScrollView>
    );
  };

  const renderDetailsStep = () => {
    if (!selected) return null;
    const lines = (selected.instructions ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const instructionLines =
      lines.length > 0 ? lines : fallbackInstructions(selected.label);

    return (
      <ScrollView contentContainerStyle={styles.content}>
        <View
          style={[
            styles.receiverCard,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <Text style={[styles.receiverLabel, { color: theme.textSecondary }]}>
            Send ৳{VERIFICATION_AMOUNT_BDT} to this {selected.label} number
          </Text>
          <Text
            selectable
            style={[styles.receiverNumber, { color: theme.text }]}
          >
            {selected.receiverNumber}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy receiver number"
            onPress={() => void handleCopyNumber()}
            style={({ pressed }) => [
              styles.copyButton,
              {
                backgroundColor: theme.primary,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            {copied ? (
              <Check size={16} color={theme.primaryForeground} />
            ) : (
              <Copy size={16} color={theme.primaryForeground} />
            )}
            <Text
              style={[
                styles.copyButtonText,
                { color: theme.primaryForeground },
              ]}
            >
              {copied ? "Copied" : "Copy number"}
            </Text>
          </Pressable>
        </View>

        <View
          style={[
            styles.warningCard,
            {
              backgroundColor: theme.brandSoft,
              borderColor: theme.border,
            },
          ]}
        >
          <Info size={18} color={theme.text} />
          <Text style={[styles.warningText, { color: theme.text }]}>
            Send exactly ৳{VERIFICATION_AMOUNT_BDT} first, then submit the
            transaction ID below. Your badge activates after we confirm the
            payment.
          </Text>
        </View>

        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          How to pay
        </Text>
        <View style={styles.instructionsWrap}>
          {instructionLines.map((line, index) => (
            <Text
              key={`${index}-${line}`}
              style={[
                line.startsWith("Important")
                  ? styles.instructionImportant
                  : styles.instructionLine,
                {
                  color: line.startsWith("Important")
                    ? theme.primary
                    : theme.textSecondary,
                  fontWeight: line.startsWith("Important") ? "700" : "400",
                },
              ]}
            >
              {line}
            </Text>
          ))}
        </View>

        <Text style={[styles.sectionTitle, { color: theme.text }]}>Amount</Text>
        <View
          style={[
            styles.amountRow,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <Text style={[styles.amountValue, { color: theme.text }]}>
            ৳{VERIFICATION_AMOUNT_BDT}
          </Text>
          <Text style={[styles.amountSub, { color: theme.textSecondary }]}>
            Fixed price · 30 days
          </Text>
        </View>

        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Transaction ID
        </Text>
        <View
          style={[
            styles.inputRow,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: trxError ? theme.error : theme.border,
            },
          ]}
        >
          <TextInput
            accessibilityLabel="Transaction ID"
            autoCapitalize="characters"
            autoCorrect={false}
            placeholder="e.g. 9HX7KLM2AB"
            placeholderTextColor={theme.textSecondary}
            value={trxIdText}
            onChangeText={(text) => {
              setTrxIdText(text);
              if (trxError) setTrxError(null);
            }}
            style={[styles.input, { color: theme.text }]}
          />
        </View>
        <Text style={[styles.fieldHint, { color: theme.textSecondary }]}>
          Paste the TrxID from your {selected.label} confirmation.
        </Text>
        {trxError ? (
          <Text style={[styles.fieldError, { color: theme.error }]}>
            {trxError}
          </Text>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Submit verification payment"
          disabled={submitting}
          onPress={() => void handleSubmit()}
          style={({ pressed }) => [
            styles.submitButton,
            {
              backgroundColor: theme.primary,
              opacity: submitting ? 0.45 : pressed ? 0.8 : 1,
            },
          ]}
        >
          {submitting ? (
            <ActivityIndicator size="small" color={theme.primaryForeground} />
          ) : (
            <Text
              style={[
                styles.submitButtonText,
                { color: theme.primaryForeground },
              ]}
            >
              Submit Payment
            </Text>
          )}
        </Pressable>
      </ScrollView>
    );
  };

  const renderSuccessStep = () => {
    if (!submitted) return null;
    const methodLabel =
      methods.find((m) => m.paymentMethod === submitted.paymentMethod)?.label ??
      (submitted.paymentMethod === "bkash" ? "bKash" : "Nagad");

    return (
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.successHeader}>
          <BadgeCheck size={52} color={theme.primary} />
          <Text style={[styles.successTitle, { color: theme.text }]}>
            Payment submitted
          </Text>
          <Text style={[styles.successSub, { color: theme.textSecondary }]}>
            Your payment is pending verification. Your Verified Profile badge
            activates for 30 days once we confirm the payment.
          </Text>
        </View>

        <View
          style={[
            styles.detailCard,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
              Request ID
            </Text>
            <Text style={[styles.detailValue, { color: theme.text }]}>
              #{submitted.id.slice(0, 8).toUpperCase()}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
              Amount
            </Text>
            <Text style={[styles.detailValue, { color: theme.text }]}>
              {formatBdtFromPoisha(VERIFICATION_AMOUNT_POISHA)}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
              Payment method
            </Text>
            <Text style={[styles.detailValue, { color: theme.text }]}>
              {methodLabel}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
              Transaction ID
            </Text>
            <Text style={[styles.detailValue, { color: theme.text }]}>
              {submitted.transactionId}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
              Submitted
            </Text>
            <Text style={[styles.detailValue, { color: theme.text }]}>
              {formatWalletDateTime(submitted.createdAt)}
            </Text>
          </View>
          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>
              Status
            </Text>
            <View
              style={[styles.statusChip, { backgroundColor: theme.brandSoft }]}
            >
              <Clock size={13} color={theme.text} />
              <Text style={[styles.statusChipText, { color: theme.text }]}>
                Pending Verification
              </Text>
            </View>
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to verified profile"
          onPress={() => router.replace("/verified-profile")}
          style={({ pressed }) => [
            styles.submitButton,
            {
              backgroundColor: theme.primary,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
        >
          <Text
            style={[
              styles.submitButtonText,
              { color: theme.primaryForeground },
            ]}
          >
            Back to Verified Profile
          </Text>
        </Pressable>
      </ScrollView>
    );
  };

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.screen, { backgroundColor: theme.background }]}
    >
      {renderHeader()}
      {step === "methods"
        ? renderMethodsStep()
        : step === "details"
          ? renderDetailsStep()
          : renderSuccessStep()}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  backButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    height: 36,
    justifyContent: "center",
    width: 36,
  },
  title: { fontSize: 20, fontWeight: "700", letterSpacing: -0.3 },
  centered: {
    alignItems: "center",
    flex: 1,
    gap: 8,
    justifyContent: "center",
    padding: 24,
  },
  emptyTitle: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  emptySub: { fontSize: 13, textAlign: "center" },
  retryButton: {
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  retryText: { fontSize: 14, fontWeight: "600" },
  content: { gap: 14, padding: 16, paddingBottom: 32 },
  heading: { fontSize: 18, fontWeight: "700" },
  subHeading: { fontSize: 13, lineHeight: 19, marginTop: -8 },
  priceCard: {
    borderRadius: 20,
    borderWidth: 1.5,
    gap: 4,
    padding: 18,
  },
  priceLabel: { fontSize: 13, fontWeight: "700" },
  priceAmount: { fontSize: 34, fontWeight: "800" },
  pricePeriod: { fontSize: 15, fontWeight: "600" },
  priceSub: { fontSize: 13, lineHeight: 19 },
  methodCard: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 12,
    padding: 16,
  },
  methodIconWrap: {
    alignItems: "center",
    borderRadius: 999,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  methodTextWrap: { flex: 1, gap: 2 },
  methodLabel: { fontSize: 16, fontWeight: "700" },
  methodSub: { fontSize: 13 },
  unavailableCard: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    gap: 8,
    padding: 24,
  },
  unavailableTitle: { fontSize: 16, fontWeight: "700", textAlign: "center" },
  unavailableSub: { fontSize: 13, lineHeight: 19, textAlign: "center" },
  sectionTitle: { fontSize: 16, fontWeight: "700", marginTop: 4 },
  historyCard: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 4,
    padding: 14,
  },
  historyTopRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  historyAmount: { fontSize: 15, fontWeight: "700" },
  historyMeta: { fontSize: 12, lineHeight: 17 },
  receiverCard: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    padding: 18,
  },
  receiverLabel: { fontSize: 13, textAlign: "center" },
  receiverNumber: {
    fontSize: 24,
    fontWeight: "800",
    letterSpacing: 0.5,
    textAlign: "center",
  },
  copyButton: {
    alignItems: "center",
    borderRadius: 999,
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 9,
  },
  copyButtonText: { fontSize: 14, fontWeight: "700" },
  warningCard: {
    alignItems: "center",
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    padding: 14,
  },
  warningText: { flex: 1, fontSize: 14, fontWeight: "600", lineHeight: 20 },
  instructionsWrap: { gap: 6 },
  instructionLine: { fontSize: 14, lineHeight: 20 },
  instructionImportant: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  amountRow: {
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 16,
  },
  amountValue: { fontSize: 18, fontWeight: "800" },
  amountSub: { fontSize: 12, fontWeight: "600" },
  inputRow: {
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
  },
  input: { flex: 1, fontSize: 16, fontWeight: "600", minHeight: 52 },
  fieldHint: { fontSize: 12, marginTop: -6 },
  fieldError: { fontSize: 12, fontWeight: "600", marginTop: -6 },
  submitButton: {
    alignItems: "center",
    borderRadius: 999,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  submitButtonText: { fontSize: 16, fontWeight: "700" },
  successHeader: { alignItems: "center", gap: 10, paddingVertical: 8 },
  successTitle: { fontSize: 20, fontWeight: "800" },
  successSub: { fontSize: 13, lineHeight: 19, textAlign: "center" },
  detailCard: {
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    padding: 16,
  },
  detailRow: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  detailLabel: { fontSize: 13 },
  detailValue: { fontSize: 14, fontWeight: "700" },
  statusChip: {
    alignItems: "center",
    borderRadius: 999,
    flexDirection: "row",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  statusChipRejected: { borderWidth: 1 },
  statusChipText: { fontSize: 11, fontWeight: "700" },
});
