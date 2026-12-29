import { useEffect, useState } from "react";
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

function elapsed(since: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const two = (value: number) => String(value).padStart(2, "0");
  return hours > 0
    ? `${hours}:${two(minutes % 60)}:${two(seconds % 60)}`
    : `${minutes}:${two(seconds % 60)}`;
}

/** Keeps its own clock so a ticking second re-renders this text and nothing around it. */
function ElapsedText({ since, color }: { readonly since: number; readonly color: string }) {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- subscribe this one label to the wall clock
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text
      accessibilityElementsHidden
      numberOfLines={1}
      style={[statusStyles.label, statusStyles.elapsed, { color }]}
    >
      {elapsed(since, now)}
    </Text>
  );
}

export function StatusPill({
  label,
  tone = "neutral",
  icon,
  dot,
  since,
}: {
  readonly label: string;
  readonly tone?: StatusPillTone;
  readonly icon?: string;
  readonly dot?: StatusDotTone;
  readonly since?: number;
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
    <View style={[statusStyles.pill, { backgroundColor }]}>
      {dot ? (
        <StatusDot tone={dot} size={6} />
      ) : icon ? (
        <SFSymbol name={icon} size={11} weight="semibold" tone={iconTone} />
      ) : null}
      <Text numberOfLines={1} style={[statusStyles.label, { color: textColor }]}>
        {label}
      </Text>
      {since === undefined ? null : <ElapsedText since={since} color={textColor} />}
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
  elapsed: {
    flexShrink: 0,
    fontVariant: ["tabular-nums"],
  },
});
