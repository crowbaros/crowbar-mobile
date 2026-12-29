import type { ReactElement } from "react";
import { StyleSheet, useWindowDimensions } from "react-native";
import {
  EnrichedMarkdownText,
  type LinkPressEvent,
  type MarkdownCodeBlock,
  type MarkdownLinkOccurrence,
  type MarkdownStyle,
  type LinkContextMenuItem,
} from "react-native-enriched-markdown";
import { radius, spacing, typography, useTheme, type ThemeTokens } from "../../design/tokens";
import { styles } from "./primitives";

function proseStyle(theme: ThemeTokens, fontScale: number): MarkdownStyle {
  const body = {
    ...styles.body,
    color: theme.text.primary,
    marginTop: 0,
    marginBottom: spacing.md,
  };
  const heading = (fontSize: number, lineHeight: number) => ({
    ...typography.bold,
    color: theme.text.primary,
    fontSize,
    lineHeight,
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
  });
  const minor = { ...heading(16, 22), ...typography.label };
  const box = {
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.border.subtle,
  };
  // Bullets, numbers and checkboxes share one column. It grows with the text, up to a point: at the
  // largest sizes the words need the width more.
  const markerColumn = 24 * Math.min(fontScale, 1.5);
  // About as wide as "99.", which a numbered list always reserves.
  const numberColumn = 26 * fontScale;
  // The largest mark that still fits the column.
  const markScale = Math.min(fontScale, 2.4);
  return {
    paragraph: body,
    h1: heading(24, 30),
    h2: heading(20, 26),
    h3: heading(18, 24),
    h4: minor,
    h5: minor,
    h6: minor,
    strong: { fontWeight: "bold" },
    link: { color: theme.accent, underline: true },
    strikethrough: { color: theme.text.muted },
    code: {
      fontSize: styles.code.fontSize,
      color: theme.text.primary,
      backgroundColor: theme.bg.surface,
      borderColor: theme.border.subtle,
    },
    codeBlock: {
      ...body,
      ...box,
      ...styles.code,
      backgroundColor: theme.bg.surface,
      padding: spacing.md,
    },
    list: {
      ...body,
      bulletColor: theme.text.muted,
      markerColor: theme.text.muted,
      bulletSize: 6 * markScale,
      markerMinWidth: markerColumn,
      // Bullets under a numbered item start to the right of its text at every size.
      marginLeft: Math.max(24, numberColumn - markerColumn + spacing.sm),
      gapWidth: spacing.sm * Math.min(fontScale, 2),
      itemSpacing: spacing.xs,
    },
    taskList: {
      checkboxSize: 15 * markScale,
      checkboxBorderRadius: 3 * markScale,
      checkedColor: theme.accent,
      checkmarkColor: theme.text.onAccent,
      checkedTextColor: theme.text.primary,
      borderColor: theme.border.strong,
    },
    blockquote: {
      ...body,
      color: theme.text.muted,
      backgroundColor: "transparent",
      borderColor: theme.border.strong,
      borderWidth: 3,
      gapWidth: spacing.md,
      admonitions: {
        note: { color: theme.accent, backgroundColor: "transparent" },
        tip: { color: theme.status.live, backgroundColor: "transparent" },
        important: { color: theme.text.primary, backgroundColor: "transparent" },
        warning: { color: theme.status.warn, backgroundColor: "transparent" },
        caution: { color: theme.status.danger, backgroundColor: "transparent" },
      },
    },
    thematicBreak: {
      color: theme.border.subtle,
      height: 1,
      marginTop: spacing.sm,
      marginBottom: spacing.lg,
    },
    table: {
      ...body,
      ...box,
      fontSize: 15,
      lineHeight: 21,
      headerBackgroundColor: theme.bg.surface,
      headerTextColor: theme.text.primary,
      rowEvenBackgroundColor: "transparent",
      rowOddBackgroundColor: "transparent",
      cellPaddingHorizontal: spacing.md,
      cellPaddingVertical: spacing.sm,
    },
  };
}

/**
 * Agent Markdown as native text. One selection runs across neighboring paragraphs, headings and lists,
 * and ends at a code block, table, quote or note box. It never opens a link or loads anything itself; `onLinkPress` decides.
 */
export function Prose({
  markdown,
  streaming = false,
  linkMenu,
  onLinkPress,
  onLinksChange,
  renderCode,
}: {
  readonly markdown: string;
  readonly streaming?: boolean;
  readonly linkMenu?: Record<string, LinkContextMenuItem[]>;
  readonly onLinkPress: (event: LinkPressEvent) => void;
  readonly onLinksChange?: (links: readonly MarkdownLinkOccurrence[]) => void;
  readonly renderCode: (block: MarkdownCodeBlock) => ReactElement;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  return (
    <EnrichedMarkdownText
      flavor="github"
      markdown={markdown}
      markdownStyle={proseStyle(theme, fontScale)}
      md4cFlags={{ latexMath: false }}
      streamingAnimation={streaming}
      renderers={{ code: renderCode }}
      onLinkPress={onLinkPress}
      onLinksChange={onLinksChange}
      linkContextMenuItems={linkMenu}
      // A long-press preview would fetch the page without a tap.
      enableLinkPreview={false}
      enableTaskListItemToggle={false}
      selectionColor={theme.accent}
      selectionMenuConfig={{ copyImageUrl: { enabled: false } }}
    />
  );
}
