import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { radius, spacing, useTheme } from "../../design/tokens";
import { Button } from "./Button";
import { SFSymbol } from "./NativeControls";
import { Copy, styles } from "./primitives";
import { SelectableText } from "./SelectableText";

const collapsedLines = 10;
/** Always left free beside the bubble. One icon and a 4pt gap fill it. */
const GUTTER = 48;

/** What the person wrote, set apart from the Agent's full-width prose by side and surface alone. */
export function MessageBubble({
  parts,
  expanded,
  onExpandedChange,
  action,
  children,
}: {
  /** What was written, and the passages it quotes, in reading order. */
  readonly parts: readonly { readonly quoted: boolean; readonly text: string }[];
  /** Leave out for a message short enough to always show in full. */
  readonly expanded?: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  /** One icon, in the empty space beside the bubble so that it takes no room of its own. */
  readonly action?: ReactNode;
  /** More about this message. It waits until a long one is expanded, so there is one way to see more at a time. */
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const plain = parts.length === 1 && !parts[0]!.quoted ? parts[0] : undefined;
  // Every part takes a line or more, so later ones could not show and would only cost memory.
  const mounted = expanded === false ? parts.slice(0, collapsedLines) : parts;
  const maxHeight =
    expanded === false
      ? collapsedLines * styles.body.lineHeight * fontScale + bubbleStyles.text.paddingTop
      : undefined;
  // As tall as a bubble with one line, so the icon stays level with the first line at every text size.
  const firstLine = styles.body.lineHeight * fontScale + 2 * bubbleStyles.text.paddingTop;
  return (
    <View style={[bubbleStyles.row, { paddingLeft: action ? spacing.xs : GUTTER }]}>
      {action ? (
        <View style={{ height: Math.max(44, firstLine), justifyContent: "center" }}>{action}</View>
      ) : null}
      <View style={[bubbleStyles.bubble, { backgroundColor: theme.bg.surface }]}>
        <View style={{ maxHeight, overflow: "hidden" }}>
          {plain ? (
            <SelectableText
              text={plain.text}
              style={
                expanded === undefined
                  ? bubbleStyles.text
                  : { ...bubbleStyles.text, paddingBottom: 0 }
              }
            />
          ) : (
            <View
              style={[
                bubbleStyles.parts,
                { paddingBottom: expanded === undefined ? bubbleStyles.text.paddingBottom : 0 },
              ]}
            >
              {mounted.map(({ quoted, text }, i) =>
                quoted ? (
                  <View
                    // The parts of one message never change places.
                    key={i}
                    style={[bubbleStyles.quote, { borderLeftColor: theme.border.strong }]}
                  >
                    <SelectableText
                      text={text}
                      style={{ color: theme.text.muted, paddingHorizontal: spacing.md }}
                    />
                  </View>
                ) : (
                  <SelectableText key={i} text={text} style={{ paddingHorizontal: spacing.lg }} />
                ),
              )}
            </View>
          )}
          {expanded === false ? (
            <View
              pointerEvents="none"
              style={[
                bubbleStyles.fade,
                {
                  height: 2 * styles.body.lineHeight * fontScale,
                  backgroundImage: `linear-gradient(to bottom, ${theme.bg.surface}00, ${theme.bg.surface})`,
                },
              ]}
            />
          ) : null}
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
        {children && expanded !== false ? (
          <View style={bubbleStyles.details}>{children}</View>
        ) : null}
      </View>
    </View>
  );
}

/** A line under the bubble that says what became of the message. */
export function MessageNote({
  icon,
  tone = "muted",
  children,
}: {
  readonly icon: string;
  readonly tone?: "muted" | "warn";
  readonly children: string;
}) {
  const { fontScale } = useWindowDimensions();
  const size = 13 * Math.min(fontScale, 2);
  return (
    <View style={bubbleStyles.note}>
      <View style={{ height: styles.note.lineHeight * fontScale, justifyContent: "center" }}>
        <SFSymbol name={icon} size={size} tone={tone} />
      </View>
      <Copy kind="note" style={bubbleStyles.noteText}>
        {children}
      </Copy>
    </View>
  );
}

const bubbleStyles = StyleSheet.create({
  row: {
    alignSelf: "flex-end",
    maxWidth: "100%",
    flexDirection: "row",
    justifyContent: "flex-end",
  },
  bubble: {
    maxWidth: 560,
    flexShrink: 1,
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
  parts: { gap: spacing.sm, paddingTop: spacing.sm + 2 },
  quote: { marginLeft: spacing.lg, marginRight: spacing.xs, borderLeftWidth: 3 },
  fade: { position: "absolute", left: 0, right: 0, bottom: 0 },
  more: { alignSelf: "flex-start", marginLeft: spacing.xs },
  note: {
    flexDirection: "row",
    alignSelf: "flex-end",
    gap: spacing.xs + 2,
    paddingLeft: GUTTER,
    paddingRight: spacing.xs,
  },
  noteText: { flexShrink: 1 },
  details: { paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
});
