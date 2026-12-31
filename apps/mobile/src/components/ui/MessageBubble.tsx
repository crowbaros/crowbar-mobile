import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { radius, spacing, useTheme } from "../../design/tokens";
import { bubbleStart, fitsBubble, type BubblePart } from "./bubbleStart";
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
  expanded: wanted,
  onExpandedChange,
  onInspect,
  words,
  action,
  children,
}: {
  /** What was written, and the passages it quotes, in reading order. */
  readonly parts: readonly BubblePart[];
  /** Leave out for a message short enough to always show in full. */
  readonly expanded?: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  /** Opens a message in the Inspector that is too large for a bubble, which then never expands. */
  readonly onInspect: () => void;
  /** Its opening words, which tell that button from another message's for VoiceOver. */
  readonly words?: string;
  /** One icon, in the empty space beside the bubble so that it takes no room of its own. */
  readonly action?: ReactNode;
  /** More about this message. It waits until a long one is expanded, so there is one way to see more at a time. */
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const fits = fitsBubble(parts);
  const inspect = "Keep reading in inspector";
  const expanded = fits && wanted;
  const mounted = expanded === false ? bubbleStart(parts, collapsedLines) : parts;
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
          {mounted.map(({ quoted, text }, i) => {
            // The button below brings its own space. Beside a quote, one line needs its padding to be
            // tall enough to press, and the bar to end where its text does.
            const alone = expanded !== undefined && mounted.length === 1 && !quoted;
            const spaced = alone ? { ...bubbleStyles.text, paddingBottom: 0 } : bubbleStyles.text;
            return quoted ? (
              // The parts of one message never change places.
              <View key={i} style={bubbleStyles.quote}>
                <View style={[bubbleStyles.bar, { backgroundColor: theme.border.strong }]} />
                <SelectableText text={text} style={{ ...spaced, color: theme.text.muted }} />
              </View>
            ) : (
              <SelectableText key={i} text={text} style={spaced} />
            );
          })}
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
              title={expanded ? "Show less" : fits ? "Show more" : inspect}
              accessibilityLabel={!fits && words ? `${inspect}, ${words}` : undefined}
              variant="ghost"
              size="compact"
              onPress={() => (fits ? onExpandedChange(!expanded) : onInspect())}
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

/** A line under the bubble that says when it was sent or what became of it. */
export function MessageNote({
  icon,
  tone = "muted",
  spoken,
  children,
}: {
  readonly icon?: string;
  readonly tone?: "muted" | "warn";
  /** For VoiceOver, where the line alone doesn't say what it is about. */
  readonly spoken?: string;
  readonly children: string;
}) {
  const { fontScale } = useWindowDimensions();
  const size = 13 * Math.min(fontScale, 2);
  return (
    <View style={bubbleStyles.note}>
      {icon ? (
        <View style={{ height: styles.note.lineHeight * fontScale, justifyContent: "center" }}>
          <SFSymbol name={icon} size={size} tone={tone} />
        </View>
      ) : null}
      <Copy kind="note" accessibilityLabel={spoken} style={bubbleStyles.noteText}>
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
  quote: { marginLeft: spacing.lg - 1 },
  bar: { position: "absolute", left: 1, top: spacing.sm, bottom: spacing.sm, width: 3 },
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
