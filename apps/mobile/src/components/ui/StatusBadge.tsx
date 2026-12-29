import { StyleSheet, Text, View } from "react-native";
import { radius, spacing, typography, useTheme, type ThemeTokens } from "../../design/tokens";
import { SFSymbol, type SymbolTone } from "./NativeControls";

type StatusDotTone = "live" | "working" | "warn" | "danger" | "unread" | "muted";
type StatusPillTone = "live" | "working" | "warn" | "danger" | "neutral" | "accent";

function dotColor(theme: ThemeTokens, tone: StatusDotTone): string {
  switch (tone) {
    case "live":
      return theme.status.live;
    case "working":
      return theme.agent;
    case "warn":
      return theme.status.warn;
    case "danger":
      return theme.status.danger;
    case "unread":
      return theme.accent;
    default:
      return theme.text.muted;
  }
}

export function StatusDot({
  tone,
  size = 8,
}: {
  readonly tone: StatusDotTone;
  readonly size?: number;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityElementsHidden
      style={{
        width: size,
        height: size,
        borderRadius: radius.pill,
        backgroundColor: dotColor(theme, tone),
        flexShrink: 0,
      }}
    />
  );
}

export function StatusPill({
  label,
  tone = "neutral",
  icon,
  dot,
  multiline = false,
}: {
  readonly label: string;
  readonly tone?: StatusPillTone;
  readonly icon?: string;
  readonly dot?: StatusDotTone;
  readonly multiline?: boolean;
}) {
  const theme = useTheme();
  const backgroundColor =
    tone === "live" || tone === "accent"
      ? theme.bg.accentSurface
      : tone === "working"
        ? theme.bg.agentSurface
        : tone === "warn"
          ? theme.bg.warnSurface
          : tone === "danger"
            ? theme.bg.dangerSurface
            : theme.mode === "Dark"
              ? theme.bg.elevated
              : theme.bg.surface;
  const textColor =
    tone === "live" || tone === "accent"
      ? theme.accent
      : tone === "working"
        ? theme.agent
        : tone === "warn"
          ? theme.status.warn
          : tone === "danger"
            ? theme.status.danger
            : theme.text.muted;
  const iconTone: SymbolTone =
    tone === "live" || tone === "accent"
      ? "accent"
      : tone === "working"
        ? "agent"
        : tone === "warn"
          ? "warn"
          : tone === "danger"
            ? "danger"
            : "muted";

  return (
    <View
      style={[
        statusStyles.pill,
        { backgroundColor, borderRadius: multiline ? radius.lg : radius.pill },
      ]}
    >
      {dot ? (
        <StatusDot tone={dot} size={6} />
      ) : icon ? (
        <SFSymbol name={icon} size={11} weight="semibold" tone={iconTone} />
      ) : null}
      <Text numberOfLines={multiline ? 2 : 1} style={[statusStyles.label, { color: textColor }]}>
        {label}
      </Text>
    </View>
  );
}

const statusStyles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    borderCurve: "continuous",
    alignSelf: "flex-start",
    flexShrink: 1,
  },
  label: {
    ...typography.label,
    fontSize: 12,
    lineHeight: 16,
    flexShrink: 1,
  },
});
