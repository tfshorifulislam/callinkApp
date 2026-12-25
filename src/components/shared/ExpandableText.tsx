import { useRouter } from "expo-router";
import { memo, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

type ExpandableTextProps = {
  text: string;
  authorName?: string;
  authorStyle?: object;
  textStyle?: object;
  theme?: {
    text: string;
    textSecondary: string;
  };
};

type TextPart =
  | { type: "text"; value: string }
  | { type: "hashtag"; value: string; tag: string };

const HASHTAG_SPLIT_REGEX = /(#[A-Za-z0-9_]{1,64})/g;

function parseTextWithHashtags(raw: string): TextPart[] {
  const parts: TextPart[] = [];
  let lastIndex = 0;
  HASHTAG_SPLIT_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HASHTAG_SPLIT_REGEX.exec(raw)) !== null) {
    const idx = match.index;
    const prevChar = idx > 0 ? raw[idx - 1] : "";
    // Only treat '#' as a hashtag when preceded by start of string or non-word char
    if (prevChar && /[A-Za-z0-9_]/.test(prevChar)) {
      continue;
    }
    if (idx > lastIndex) {
      parts.push({ type: "text", value: raw.slice(lastIndex, idx) });
    }
    const token = match[1];
    parts.push({
      type: "hashtag",
      value: token,
      tag: token.slice(1).toLowerCase(),
    });
    lastIndex = idx + token.length;
  }
  if (lastIndex < raw.length) {
    parts.push({ type: "text", value: raw.slice(lastIndex) });
  }
  return parts;
}

const ExpandableText = memo(function ExpandableText({
  text,
  authorName,
  authorStyle,
  textStyle,
  theme: themeProp,
}: ExpandableTextProps) {
  const theme = useTheme();
  const router = useRouter();
  const resolvedTheme = themeProp ?? theme;
  const parts = useMemo(() => parseTextWithHashtags(text ?? ""), [text]);

  if (!text?.trim()) return null;

  return (
    <View style={styles.container}>
      <Text
        style={[
          styles.visibleText,
          { color: resolvedTheme.text },
          textStyle,
        ]}
      >
        {authorName && <Text style={authorStyle}>{authorName} </Text>}
        {parts.map((part, i) =>
          part.type === "hashtag" ? (
            <Text
              key={`${i}-${part.tag}`}
              style={[styles.hashtag, { color: theme.primary }]}
              onPress={() =>
                router.push({
                  pathname: "/hashtag",
                  params: { tag: part.tag },
                } as never)
              }
            >
              {part.value}
            </Text>
          ) : (
            part.value
          ),
        )}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    position: "relative",
  },
  visibleText: {},
  hashtag: {
    fontWeight: "600",
  },
});

export { ExpandableText, parseTextWithHashtags };
