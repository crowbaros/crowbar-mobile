import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { ICON_SLOT, useSymbolScale } from "./DisclosureRow";
import { SFSymbol } from "./NativeControls";
import { Shimmer } from "./Output";
import { ElapsedText } from "./StatusBadge";

/** One piece of work that was given away: who does it, how it stands, and a line about it. */
export function DelegateRow({
  mark,
  title,
  status,
  since,
  tone,
  active = false,
  line,
  spoken,
  selected = false,
  onPress,
}: {
  readonly mark: ReactNode;
  readonly title: string;
  readonly status?: string;
  /** Shown as a clock in place of `status`. */
  readonly since?: number;
  readonly tone: "muted" | "warn" | "danger" | "agent";
  /** It goes on right now. */
  readonly active?: boolean;
  readonly line?: string;
  /** Said in place of what the clock or the missing status can't say. */
  readonly spoken?: string;
  /** It is open beside this. */
  readonly selected?: boolean;
  /** Without it there is nothing to open, and the row is only text. */
  readonly onPress?: () => void;
}) {
  const theme = useTheme();
  const scale = useSymbolScale();
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  const large = fontScale >= 1.3;
  const color =
    tone === "warn"
      ? theme.status.warn
      : tone === "danger"
        ? theme.status.danger
        : tone === "agent"
          ? theme.agent
          : theme.text.muted;
  const firstLine = { height: 20 * fontScale, justifyContent: "center" } as const;
  const label = [title, spoken ?? status, spoken === "Done" && status, line]
    .filter(Boolean)
    .join(", ");
  const content = (pressed: boolean) => (
    <View
      style={[
        rowStyles.row,
        {
          backgroundColor: pressed
            ? theme.bg.pressed
            : selected
              ? theme.bg.accentSurface
              : "transparent",
          outlineColor: theme.focus,
          outlineWidth: focused ? 2 : 0,
        },
      ]}
    >
      <View style={[rowStyles.mark, firstLine, { width: ICON_SLOT * scale }]}>{mark}</View>
      <View style={rowStyles.text}>
        <View style={[rowStyles.head, large && rowStyles.stacked]}>
          <Shimmer active={active} style={rowStyles.title}>
            <Text
              numberOfLines={large ? 3 : 2}
              style={[rowStyles.titleText, { color: theme.text.primary }]}
            >
              {title}
            </Text>
          </Shimmer>
          {since !== undefined ? (
            <ElapsedText since={since} style={[rowStyles.status, { color }]} />
          ) : status ? (
            <Text numberOfLines={large ? 2 : 1} style={[rowStyles.status, { color }]}>
              {status}
            </Text>
          ) : null}
        </View>
        {line ? (
          <Text numberOfLines={large ? 3 : 1} style={[rowStyles.line, { color: theme.text.muted }]}>
            {line}
          </Text>
        ) : null}
      </View>
      {onPress ? (
        <View style={firstLine}>
          <SFSymbol name="chevron.right" size={10 * scale} weight="semibold" tone="muted" />
        </View>
      ) : null}
    </View>
  );
  if (!onPress)
    return (
      <View accessible accessibilityLabel={label} style={rowStyles.target}>
        {content(false)}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Opens its conversation"
      accessibilityState={{ selected }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={rowStyles.target}
    >
      {({ pressed }) => content(pressed)}
    </Pressable>
  );
}

const rowStyles = StyleSheet.create({
  target: { minHeight: 44, justifyContent: "center" },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    marginHorizontal: -spacing.xs,
    borderRadius: radius.sm,
    borderCurve: "continuous",
  },
  mark: { alignItems: "center", flexShrink: 0 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  head: { flexDirection: "row", alignItems: "baseline", gap: spacing.md },
  stacked: { flexDirection: "column", alignItems: "flex-start", gap: 0 },
  title: { flexShrink: 1, flexGrow: 1, minWidth: 0 },
  titleText: { ...typography.body, fontSize: 15, lineHeight: 20 },
  status: { ...typography.label, fontSize: 13, lineHeight: 20, flexShrink: 0 },
  line: { ...typography.body, fontSize: 14, lineHeight: 19 },
});
