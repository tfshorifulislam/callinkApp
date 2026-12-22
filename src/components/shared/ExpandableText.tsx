import { memo } from "react";
import { StyleSheet, Text, View } from "react-native";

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

const ExpandableText = memo(function ExpandableText({
  text,
  authorName,
  authorStyle,
  textStyle,
  theme,
}: ExpandableTextProps) {
  if (!text?.trim()) return null;

  return (
    <View style={styles.container}>
      <Text style={[styles.visibleText, { color: theme?.text }, textStyle]}>
        {authorName && <Text style={authorStyle}>{authorName} </Text>}
        {text}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    position: "relative",
  },
  visibleText: {},
});

export { ExpandableText };
