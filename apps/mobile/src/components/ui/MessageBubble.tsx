import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { radius, spacing, useTheme } from "../../design/tokens";
import { Button } from "./Button";
import { styles } from "./primitives";
import { SelectableText } from "./SelectableText";

const collapsedLines = 10;

/** What the person wrote, set apart from the Agent's full-width prose by side and surface alone. */
export function MessageBubble({
  text,
  expanded,
  onExpandedChange,
  children,
}: {
  readonly text: string;
  /** Leave out for a message short enough to always show in full. */
  readonly expanded?: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const maxHeight =
    expanded === false
      ? collapsedLines * styles.body.lineHeight * fontScale + bubbleStyles.text.paddingTop
      : undefined;
  return (
    <View style={[bubbleStyles.bubble, { backgroundColor: theme.bg.surface }]}>
      <View style={{ maxHeight, overflow: "hidden" }}>
        <SelectableText
          text={text}
          style={
            expanded === undefined ? bubbleStyles.text : { ...bubbleStyles.text, paddingBottom: 0 }
          }
        />
      </View>
      {expanded !== undefined ? (
        <View style={bubbleStyles.more}>
          <Button
            title={expanded ? "Show less" : "Show more"}
            variant="ghost"
            size="compact"
            onPress={() => onExpandedChange(!expanded)}
          />
        </View>
      ) : null}
      {children ? <View style={bubbleStyles.details}>{children}</View> : null}
    </View>
  );
}

const bubbleStyles = StyleSheet.create({
  bubble: {
    alignSelf: "flex-end",
    maxWidth: 560,
    marginLeft: spacing.xxl + spacing.lg,
    borderRadius: radius.xl,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  // On the text itself, so pressing anywhere in the bubble starts a selection.
  text: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm + 2,
    paddingBottom: spacing.sm + 2,
  },
  more: { alignSelf: "flex-start", marginLeft: spacing.xs },
  details: { paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
});
