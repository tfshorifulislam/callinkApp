import { memo, useState, useCallback } from "react";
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

const SEE_MORE_TEXT = " See more";
const SEE_LESS_TEXT = " See less";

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

  // Measure the full text without truncation to detect overflow
  const handleMeasureLayout = useCallback(
    (e: { nativeEvent: { lines: readonly { text: string }[] } }) => {
      if (e.nativeEvent.lines.length > maxLines) {
        setShowSeeMore(true);
      }
    },
    [maxLines]
  );

  const handlePress = () => {
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    onToggleExpand?.(nextExpanded);
  };

  if (!text?.trim()) return null;

  return (
    <View style={styles.container}>
      {/* Hidden text for measurement - no numberOfLines limit */}
      <Text
        onTextLayout={handleMeasureLayout}
        style={[
          styles.measureText,
          { color: theme?.text },
          textStyle,
        ]}
      >
        {authorName && (
          <Text style={authorStyle}>{authorName} </Text>
        )}
        {text}
      </Text>

      {/* Visible text - includes See more/less inline */}
      {showSeeMore ? (
        <Text
          numberOfLines={expanded ? undefined : maxLines}
          ellipsizeMode="tail"
          style={[
            styles.visibleText,
            { color: theme?.text },
            textStyle,
          ]}
        >
          {authorName && (
            <Text style={authorStyle}>{authorName} </Text>
          )}
          {expanded ? (
            <>
              {text}
              <Text
                style={[
                  styles.seeMoreInline,
                  { color: theme?.textSecondary },
                  seeMoreStyle,
                ]}
                onPress={handlePress}
              >
                {SEE_LESS_TEXT}
              </Text>
            </>
          ) : (
            <>
              {text}
              <Text
                style={[
                  styles.seeMoreInline,
                  { color: theme?.textSecondary },
                  seeMoreStyle,
                ]}
                onPress={handlePress}
              >
                {SEE_MORE_TEXT}
              </Text>
            </>
          )}
        </Text>
      ) : (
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
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    // Container for both measure and visible text
  },
  measureText: {
    // Hidden but measurable
    opacity: 0,
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 0,
  },
  visibleText: {
    // Actual visible text
  },
  seeMoreInline: {
    fontSize: 13,
    fontWeight: "600",
  },
});

export { ExpandableText };