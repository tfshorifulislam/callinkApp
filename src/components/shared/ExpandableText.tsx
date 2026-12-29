import { useRouter } from "expo-router";
import { memo, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";

type MentionTarget = {
  id: string;
  username: string;
};

type ExpandableTextProps = {
  text: string;
  authorName?: string;
  authorStyle?: object;
  textStyle?: object;
  mentionedUsers?: MentionTarget[];
  onPressMention?: (mention: MentionTarget) => void;
  theme?: {
    text: string;
    textSecondary: string;
  };
};

type TextPart =
  | { type: "text"; value: string }
  | { type: "hashtag"; value: string; tag: string }
  | { type: "mention"; value: string; username: string };

const TOKEN_SPLIT_REGEX = /(#[A-Za-z0-9_]{1,64}|@[A-Za-z0-9_]{2,50})/g;

function parseTextTokens(raw: string): TextPart[] {
  const parts: TextPart[] = [];
  let lastIndex = 0;
  TOKEN_SPLIT_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_SPLIT_REGEX.exec(raw)) !== null) {
    const idx = match.index;
    const prevChar = idx > 0 ? raw[idx - 1] : "";
    if (prevChar && /[A-Za-z0-9_]/.test(prevChar)) {
      continue;
    }
    if (idx > lastIndex) {
      parts.push({ type: "text", value: raw.slice(lastIndex, idx) });
    }
    const token = match[1];
    if (token.startsWith("#")) {
      parts.push({
        type: "hashtag",
        value: token,
        tag: token.slice(1).toLowerCase(),
      });
    } else {
      parts.push({
        type: "mention",
        value: token,
        username: token.slice(1).toLowerCase(),
      });
    }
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
  mentionedUsers,
  onPressMention,
  theme: themeProp,
}: ExpandableTextProps) {
  const theme = useTheme();
  const router = useRouter();
  const resolvedTheme = themeProp ?? theme;
  const parts = useMemo(() => parseTextTokens(text ?? ""), [text]);
  const mentionByUsername = useMemo(() => {
    const map = new Map<string, MentionTarget>();
    for (const m of mentionedUsers ?? []) {
      map.set(m.username.toLowerCase(), m);
    }
    return map;
  }, [mentionedUsers]);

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
        {parts.map((part, i) => {
          if (part.type === "hashtag") {
            return (
              <Text
                key={`${i}-h-${part.tag}`}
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
            );
          }
          if (part.type === "mention") {
            const mentioned = mentionByUsername.get(part.username);
            return (
              <Text
                key={`${i}-m-${part.username}`}
                style={[styles.hashtag, { color: theme.primary }]}
                onPress={
                  mentioned
                    ? () => {
                        if (onPressMention) {
                          onPressMention(mentioned);
                        } else {
                          router.navigate({
                            pathname: "/",
                            params: {
                              homeTab: "profile",
                              viewUserId: mentioned.id,
                              viewUsername: mentioned.username,
                              viewUserAt: String(Date.now()),
                            },
                          } as never);
                        }
                      }
                    : undefined
                }
              >
                {part.value}
              </Text>
            );
          }
          return part.value;
        })}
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

export { ExpandableText, parseTextTokens };
