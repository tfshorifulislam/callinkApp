import { RefreshCw, X } from "lucide-react-native";
import { memo, useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useTheme } from "@/hooks/use-theme";
import type { StatusItem } from "@/types/chat";

type RepostModalProps = {
  item: StatusItem | null;
  currentUserId: string;
  onClose: () => void;
  onRepost: (item: StatusItem) => void;
  onQuoteRepost: (item: StatusItem, quoteText: string) => void;
  onUndoRepost: (item: StatusItem) => void;
};

const MAX_QUOTE_CHARS = 500;

export const RepostModal = memo(function RepostModal({
  item,
  currentUserId,
  onClose,
  onRepost,
  onQuoteRepost,
  onUndoRepost,
}: RepostModalProps) {
  const theme = useTheme();
  const [quoteText, setQuoteText] = useState("");
  const [quoteMode, setQuoteMode] = useState(false);

  useEffect(() => {
    setQuoteText("");
    setQuoteMode(false);
  }, [item?.id]);

  if (!item) return null;

  const isOwnPost = item.userId === currentUserId;
  const isReposted = Boolean(item.repostedByMe);
  const trimmedQuote = quoteText.trim();

  return (
    <Modal
      visible={Boolean(item)}
      transparent
      animationType="slide"
      statusBarTranslucent={false}
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.backdropWrap}
      >
        <Pressable
          style={[styles.backdrop, { backgroundColor: theme.backdrop }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.sheetBg,
              borderColor: theme.border,
            },
          ]}
        >
          <View
            style={[styles.handle, { backgroundColor: theme.sheetHandle }]}
          />

          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.text }]}>
              {quoteMode ? "Quote Repost" : "Repost"}
            </Text>
            <Pressable
              accessibilityLabel="Close"
              hitSlop={8}
              onPress={onClose}
            >
              <X size={20} color={theme.textSecondary} />
            </Pressable>
          </View>

          {isOwnPost ? (
            <Text style={[styles.ownHint, { color: theme.textSecondary }]}>
              You cannot repost your own post.
            </Text>
          ) : !quoteMode ? (
            <View style={styles.actionsList}>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (isReposted) {
                    onUndoRepost(item);
                  } else {
                    onRepost(item);
                  }
                  onClose();
                }}
                style={({ pressed }) => [
                  styles.optionBtn,
                  {
                    backgroundColor: theme.sheetOptionBg,
                    borderColor: theme.sheetOptionBorder,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <RefreshCw
                  size={18}
                  color={isReposted ? theme.error : theme.primary}
                />
                <Text
                  style={[
                    styles.optionText,
                    { color: isReposted ? theme.error : theme.text },
                  ]}
                >
                  {isReposted ? "Undo Repost" : "Repost"}
                </Text>
              </Pressable>

              {!isReposted ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setQuoteMode(true)}
                  style={({ pressed }) => [
                    styles.optionBtn,
                    {
                      backgroundColor: theme.sheetOptionBg,
                      borderColor: theme.sheetOptionBorder,
                      opacity: pressed ? 0.8 : 1,
                    },
                  ]}
                >
                  <RefreshCw size={18} color={theme.text} />
                  <Text style={[styles.optionText, { color: theme.text }]}>
                    Quote Repost
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              bounces={false}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.quoteWrap}
            >
              <TextInput
                autoFocus
                multiline
                maxLength={MAX_QUOTE_CHARS}
                value={quoteText}
                onChangeText={setQuoteText}
                placeholder="Add your thoughts..."
                placeholderTextColor={theme.textSecondary}
                style={[
                  styles.quoteInput,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                    color: theme.text,
                  },
                ]}
              />

              <View
                style={[
                  styles.originalPreview,
                  {
                    backgroundColor: theme.backgroundElement,
                    borderColor: theme.border,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.previewAuthor, { color: theme.text }]}
                >
                  {item.author?.name} (@{item.author?.username})
                </Text>
                <Text
                  numberOfLines={2}
                  style={[
                    styles.previewBody,
                    { color: theme.textSecondary },
                  ]}
                >
                  {item.textContent || `${item.type.toUpperCase()} post`}
                </Text>
              </View>

              <View style={styles.quoteFooter}>
                <Text
                  style={[styles.charCount, { color: theme.textSecondary }]}
                >
                  {quoteText.length} / {MAX_QUOTE_CHARS}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={!trimmedQuote}
                  onPress={() => {
                    if (!trimmedQuote) return;
                    onQuoteRepost(item, trimmedQuote);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.submitBtn,
                    {
                      backgroundColor: theme.primary,
                      opacity: !trimmedQuote ? 0.45 : pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.submitText,
                      { color: theme.primaryForeground },
                    ]}
                  >
                    Quote Repost
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdropWrap: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 12,
    maxHeight: "88%",
    paddingBottom: 24,
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  handle: {
    alignSelf: "center",
    borderRadius: 999,
    height: 4,
    width: 36,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
  },
  ownHint: {
    fontSize: 14,
    paddingVertical: 12,
    textAlign: "center",
  },
  actionsList: {
    gap: 10,
  },
  optionBtn: {
    alignItems: "center",
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  optionText: {
    fontSize: 15,
    fontWeight: "600",
  },
  quoteWrap: {
    gap: 10,
  },
  quoteInput: {
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 15,
    minHeight: 84,
    padding: 12,
    textAlignVertical: "top",
  },
  originalPreview: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
    padding: 10,
  },
  previewAuthor: {
    fontSize: 13,
    fontWeight: "600",
  },
  previewBody: {
    fontSize: 13,
  },
  quoteFooter: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  charCount: {
    fontSize: 12,
  },
  submitBtn: {
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 9,
  },
  submitText: {
    fontSize: 14,
    fontWeight: "700",
  },
});
