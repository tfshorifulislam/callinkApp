import * as Clipboard from "expo-clipboard";
import { useFocusEffect, useRouter } from "expo-router";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronRight,
  Clock,
  Copy,
  History,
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
  formatBdtFromPoisha,
  formatWalletDateTime,
  parseBdtToPoisha,
} from "@/services/api/wallet-format";
import {
  createDepositRequest,
  getDepositPaymentMethods,
  type DepositPaymentMethodInfo,
  type DepositRequest,
} from "@/services/api/wallet.api";

type Step = "methods" | "details" | "success";

function normalizeTrxId(raw: string): string {
  return raw.replace(/\s+/g, "").toUpperCase();
}

function fallbackInstructions(label: string): string[] {
  return [
    `1. Open your ${label} app`,
    '2. Tap "Send Money"',
    "3. Enter the receiver number shown above",
    "4. Enter the amount you want to deposit",
    "5. Complete the transaction",
    "6. Copy the transaction ID (TrxID)",
    "7. Return to Callink",
    "8. Enter the transaction ID below and submit your request.",
    "Important: Send the money first, then submit this form.",
  ];
}

export default function DepositScreen() {
  const router = useRouter();
  const theme = useTheme();
  const [step, setStep] = useState<Step>("methods");
  const [methods, setMethods] = useState<DepositPaymentMethodInfo[]>([]);
  const [selected, setSelected] = useState<DepositPaymentMethodInfo | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [amountText, setAmountText] = useState("");
  const [trxIdText, setTrxIdText] = useState("");
  const [amountError, setAmountError] = useState<string | null>(null);
  const [trxError, setTrxError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submitted, setSubmitted] = useState<DepositRequest | null>(null);
  const copiedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const next = await getDepositPaymentMethods();
      setMethods(next);
      setLoadError(null);
    } catch (err) {
      const message =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Check your connection and try again.";
      setLoadError(message || "Check your connection and try again.");
    } finally {
      setLoading(false);
    }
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
      setAmountError(null);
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

  const validateAmount = useCallback(
    (text: string, method: DepositPaymentMethodInfo): string | null => {
      const poisha = parseBdtToPoisha(text);
      if (poisha === null) return "Enter a valid amount";
      if (poisha <= 0) return "Amount must be greater than zero";
      if (
        method.minAmount !== null &&
        poisha < Math.round(method.minAmount * 100)
      ) {
        return `Minimum deposit is ${formatBdtFromPoisha(Math.round(method.minAmount * 100))}`;
      }
      if (
        method.maxAmount !== null &&
        poisha > Math.round(method.maxAmount * 100)
      ) {
        return `Maximum deposit is ${formatBdtFromPoisha(Math.round(method.maxAmount * 100))}`;
      }
      return null;
    },
    [],
  );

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
    const nextAmountError = validateAmount(amountText, selected);
    const nextTrxError = validateTrxId(trxIdText);
    setAmountError(nextAmountError);
    setTrxError(nextTrxError);
    if (nextAmountError || nextTrxError) return;

    const amountPoisha = parseBdtToPoisha(amountText);
    if (amountPoisha === null) return;

    setSubmitting(true);
    try {
      const created = await createDepositRequest({
        amount: amountPoisha / 100,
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
        } else if (
          err.code === "AMOUNT_BELOW_MINIMUM" ||
          err.code === "AMOUNT_ABOVE_MAXIMUM" ||
          err.code === "INVALID_AMOUNT"
        ) {
          setAmountError(err.message);
        } else if (err.code === "PAYMENT_METHOD_UNAVAILABLE") {
          Alert.alert("Temporarily unavailable", err.message);
          setSelected(null);
          setStep("methods");
          void load();
        } else {
          Alert.alert("Could not submit deposit", err.message);
        }
      } else {
        Alert.alert(
          "Could not submit deposit",
          "Please check your connection and try again.",
        );
      }
    } finally {
      setSubmitting(false);
    }
  }, [
    selected,
    submitting,
    amountText,
    trxIdText,
    validateAmount,
    validateTrxId,
    load,
  ]);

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
      <Text style={[styles.title, { color: theme.text }]}>Add Money</Text>
    </View>
  );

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
        <Text style={[styles.heading, { color: theme.text }]}>
          Choose payment method
        </Text>
        <Text style={[styles.subHeading, { color: theme.textSecondary }]}>
          Send money with bKash or Nagad, then submit the transaction ID for
          verification.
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
              bKash and Nagad deposits are not available right now. Please check
              back later.
            </Text>
          </View>
        ) : (
          methods.map((method) => (
            <Pressable
              key={method.paymentMethod}
              accessibilityRole="button"
              accessibilityLabel={`Deposit with ${method.label}`}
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

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View deposit history"
          onPress={() => router.push("/deposit-history")}
          style={({ pressed }) => [
            styles.historyButton,
            { borderColor: theme.border, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <History size={18} color={theme.primary} />
          <Text style={[styles.historyButtonText, { color: theme.text }]}>
            View deposit history
          </Text>
        </Pressable>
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

    const limitsHint =
      selected.minAmount !== null || selected.maxAmount !== null
        ? [
            selected.minAmount !== null
              ? `Min ${formatBdtFromPoisha(Math.round(selected.minAmount * 100))}`
              : null,
            selected.maxAmount !== null
              ? `Max ${formatBdtFromPoisha(Math.round(selected.maxAmount * 100))}`
              : null,
          ]
            .filter(Boolean)
            .join(" · ")
        : null;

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
            Send Money to this {selected.label} number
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
            Send the money first, then submit the transaction ID below.
          </Text>
        </View>

        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          How to deposit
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
            styles.inputRow,
            {
              backgroundColor: theme.backgroundElement,
              borderColor: amountError ? theme.error : theme.border,
            },
          ]}
        >
          <Text style={[styles.inputPrefix, { color: theme.textSecondary }]}>
            ৳
          </Text>
          <TextInput
            accessibilityLabel="Deposit amount"
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={theme.textSecondary}
            value={amountText}
            onChangeText={(text) => {
              setAmountText(text);
              if (amountError) setAmountError(null);
            }}
            style={[styles.input, { color: theme.text }]}
          />
        </View>
        {limitsHint ? (
          <Text style={[styles.fieldHint, { color: theme.textSecondary }]}>
            {limitsHint}
          </Text>
        ) : null}
        {amountError ? (
          <Text style={[styles.fieldError, { color: theme.error }]}>
            {amountError}
          </Text>
        ) : null}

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
          accessibilityLabel="Submit deposit request"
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
              Submit Deposit Request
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
            Request submitted
          </Text>
          <Text style={[styles.successSub, { color: theme.textSecondary }]}>
            Your deposit is pending verification. We will credit your wallet
            after we confirm the payment.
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
              {formatBdtFromPoisha(submitted.amountPoisha)}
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
          accessibilityLabel="View deposit history"
          onPress={() => router.push("/deposit-history")}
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
            View Deposit History
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to wallet"
          onPress={() => router.back()}
          style={({ pressed }) => [
            styles.secondaryButton,
            { borderColor: theme.border, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={[styles.secondaryButtonText, { color: theme.text }]}>
            Back to Wallet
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
  historyButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    paddingVertical: 12,
  },
  historyButtonText: { fontSize: 14, fontWeight: "600" },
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
  sectionTitle: { fontSize: 16, fontWeight: "700", marginTop: 4 },
  instructionsWrap: { gap: 6 },
  instructionLine: { fontSize: 14, lineHeight: 20 },
  instructionImportant: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  inputRow: {
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
  },
  inputPrefix: { fontSize: 16, fontWeight: "700" },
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
  secondaryButton: {
    alignItems: "center",
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  secondaryButtonText: { fontSize: 15, fontWeight: "600" },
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
  statusChipText: { fontSize: 12, fontWeight: "700" },
});
