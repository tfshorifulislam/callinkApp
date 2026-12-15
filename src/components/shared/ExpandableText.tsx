import { memo, useState, useCallback, useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";

type ExpandableTextProps = {
  text: string;
  authorName?: string;
  authorStyle?: object;
  textStyle?: object;
  seeMoreStyle?: object;
  maxLines?: number;
  theme?: {
    text: string;
    textSecondary: string;
  };
  onToggleExpand?: (expanded: boolean) => void;
};

const SEE_MORE_TEXT = "See more";
const SEE_LESS_TEXT = "See less";

const ExpandableText = memo(function ExpandableText({
  text,
  authorName,
  authorStyle,
  textStyle,
  seeMoreStyle,
  maxLines = 2,
  theme,
  onToggleExpand,
}: ExpandableTextProps) {
  const [expanded, setExpanded] = useState(false);
  const [showSeeMore, setShowSeeMore] = useState(false);
  const [truncatedText, setTruncatedText] = useState<string>("");

  // Full text including author name for measurement
  const fullText = useMemo(() => {
    const prefix = authorName ? `${authorName} ` : "";
    return prefix + (text ?? "");
  }, [authorName, text]);

  // Measure full text layout at the container width to detect overflow and
  // extract the text that fits in maxLines, reserving room for " See more".
  const handleMeasureLayout = useCallback(
    (e: { nativeEvent: { lines: readonly { text: string; width: number }[] } }) => {
      const lines = e.nativeEvent.lines;
      if (lines.length > maxLines) {
        setShowSeeMore(true);
        // Text from the first maxLines lines
        let visible = lines.slice(0, maxLines).map((line) => line.text).join("");
        // Reserve space on the last line so " See more" fits without wrapping
        const reserve = SEE_MORE_TEXT.length + 2;
        if (visible.length > reserve) {
          visible = visible.slice(0, visible.length - reserve);
        }
        setTruncatedText(visible);
      } else {
        setShowSeeMore(false);
        setTruncatedText(fullText);
      }
    },
    [maxLines, fullText]
  );

  const handlePress = () => {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    onToggleExpand?.(nextExpanded);
  };

  // Match the caption's left padding so "See more"/"See less" start at the
  // same horizontal position as the caption's first character.
  const captionPaddingLeft = useMemo(() => {
    const style = textStyle as
      | { paddingHorizontal?: number; paddingLeft?: number }
      | undefined;
    if (!style) return 0;
    return style.paddingLeft ?? style.paddingHorizontal ?? 0;
  }, [textStyle]);

  if (!text?.trim()) return null;

  // Expanded: show the complete caption with "See less" on its own line below
  if (expanded) {
    return (
      <View style={styles.container}>
        <Text
          style={[
            styles.visibleText,
            { color: theme?.text },
            textStyle,
          ]}
        >
          {authorName && (
            <Text style={authorStyle}>{authorName} </Text>
          )}
          {text}
        </Text>

        <Text
          style={[
            styles.seeMoreInline,
            styles.seeMoreBelow,
            { paddingLeft: captionPaddingLeft },
            { color: theme?.textSecondary },
            seeMoreStyle,
          ]}
          onPress={handlePress}
        >
          {SEE_LESS_TEXT}
        </Text>
      </View>
    );
  }

  const authorPrefix = authorName ? `${authorName} ` : "";
  const captionOnly = truncatedText.slice(authorPrefix.length);

  return (
    <View style={styles.container}>
      {/* Hidden measurement text - captures full layout, never rendered visibly */}
      <Text
        onTextLayout={handleMeasureLayout}
        style={[
          styles.measureText,
          { color: theme?.text },
          textStyle,
        ]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {authorName && (
          <Text style={authorStyle}>{authorName} </Text>
        )}
        {text}
      </Text>

      {/* Visible text - hard-capped to maxLines so the full caption never shows */}
      <Text
        numberOfLines={maxLines}
        style={[
          styles.visibleText,
          { color: theme?.text },
          textStyle,
        ]}
      >
        {authorName && (
          <Text style={authorStyle}>{authorName} </Text>
        )}
        {!showSeeMore ? text : captionOnly}
      </Text>

      {/* See more on its own line below the caption */}
      {showSeeMore && (
        <Text
          style={[
            styles.seeMoreInline,
            styles.seeMoreBelow,
            { paddingLeft: captionPaddingLeft },
            { color: theme?.textSecondary },
            seeMoreStyle,
          ]}
          onPress={handlePress}
        >
          {SEE_MORE_TEXT}
        </Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    position: "relative",
  },
  measureText: {
    opacity: 0,
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
  visibleText: {},
  seeMoreInline: {
    fontSize: 13,
    fontWeight: "600",
  },
  seeMoreBelow: {
    marginTop: 2,
    paddingBottom: 4,
  },
});

export { ExpandableText };
