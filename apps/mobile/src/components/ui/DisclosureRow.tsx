import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { IconButton } from "./Button";
import { Shimmer } from "./Output";
import { SFSymbol } from "./NativeControls";
import { StatusDot } from "./StatusBadge";

type DisclosureStatus = "neutral" | "done" | "running" | "stopped" | "warn" | "error";

const STATUS_ANNOUNCEMENTS: Record<DisclosureStatus, string | undefined> = {
  neutral: undefined,
  done: "Done",
  running: "In progress",
  stopped: undefined,
  warn: undefined,
  error: undefined,
};

const TARGET = 44;
const LINE = 28;
export const ICON_SLOT = 18;
/** An open row shows what was run, short of a pasted script. The Inspector has all of it. */
const OPEN_TITLE_LINES = 8;

/** Symbols grow with the text beside them, up to where they would take its room. */
export function useSymbolScale() {
  const { fontScale } = useWindowDimensions();
  return Math.min(Math.max(fontScale, 1), 2);
}

/**
 * Rows that follow each other share one stack. Its margins take back half of a turn's 10pt gap on
 * each side, so a lone row sits close to prose and two stacks in a row still never overlap.
 */
export function DisclosureStack({ children }: { readonly children: ReactNode }) {
  return <View style={disclosureStyles.stack}>{children}</View>;
}

/** The rows inside an opened row. */
export function DisclosureList({ children }: { readonly children: ReactNode }) {
  const theme = useTheme();
  const marginLeft = (ICON_SLOT / 2) * useSymbolScale();
  return (
    <View style={[disclosureStyles.list, { marginLeft, borderLeftColor: theme.border.subtle }]}>
      {children}
    </View>
  );
}

/**
 * One quiet line that opens to detail. The line draws about 28pt tall inside a 44pt target.
 * `alert` names an outcome that must be read without opening the row.
 */
export function DisclosureRow({
  title,
  spokenKind,
  summary,
  alert,
  mutedAlert = false,
  status = "neutral",
  icon,
  expanded = false,
  opensElsewhere = false,
  disabled = false,
  onPress,
  onInspect,
  stop,
  children,
}: {
  readonly title: string;
  /** Read out before the title, where only the icon shows what kind of row this is. */
  readonly spokenKind?: string;
  readonly summary?: string;
  readonly alert?: string;
  /** The alert is no failure of the row itself, which keeps its icon. */
  readonly mutedAlert?: boolean;
  readonly status?: DisclosureStatus;
  /** Stands in for the status mark while there is nothing to report. */
  readonly icon?: string;
  readonly expanded?: boolean;
  /** The row opens the Inspector itself instead of unfolding in place. */
  readonly opensElsewhere?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  /** Offered beside the title while the row is open. */
  readonly onInspect?: () => void;
  /** For work that can be stopped by itself. */
  readonly stop?: {
    readonly label: string;
    readonly stopping: boolean;
    readonly onPress: () => void;
  };
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const scale = useSymbolScale();
  const [focused, setFocused] = useState(false);
  const large = fontScale >= 1.3;
  const firstLine = { height: 20 * fontScale, justifyContent: "center" } as const;
  const besideFirstLine = { marginTop: Math.max(0, (firstLine.height - 20) / 2) };
  const alertColor =
    status === "warn"
      ? theme.status.warn
      : status === "stopped" || mutedAlert
        ? theme.text.muted
        : theme.status.danger;
  const stopping = stop?.stopping ? "Stopping…" : undefined;
  const label = [spokenKind, title, STATUS_ANNOUNCEMENTS[status], stopping ?? alert, summary]
    .filter(Boolean)
    .join(", ");

  return (
    <View>
      <View style={disclosureStyles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={opensElsewhere ? { disabled } : { expanded, disabled }}
          accessibilityHint={opensElsewhere ? "Opens in the inspector" : undefined}
          disabled={disabled}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPress={onPress}
          style={[disclosureStyles.trigger, { opacity: disabled ? 0.5 : 1 }]}
        >
          {({ pressed }) => (
            <View
              style={[
                disclosureStyles.line,
                {
                  backgroundColor: pressed ? theme.bg.pressed : "transparent",
                  outlineColor: theme.focus,
                  outlineWidth: focused ? 2 : 0,
                },
              ]}
            >
              <View style={[disclosureStyles.leading, firstLine, { width: ICON_SLOT * scale }]}>
                {status === "error" ? (
                  <SFSymbol name="exclamationmark.circle" size={14 * scale} tone="danger" />
                ) : status === "warn" ? (
                  <SFSymbol name="exclamationmark.triangle" size={13 * scale} tone="warn" />
                ) : status === "stopped" ? (
                  <SFSymbol name="stop.circle" size={14 * scale} tone="muted" />
                ) : icon ? (
                  <SFSymbol
                    name={icon}
                    size={13 * scale}
                    weight="regular"
                    tone={status === "running" ? "agent" : "muted"}
                  />
                ) : status === "done" ? (
                  <SFSymbol name="checkmark" size={11 * scale} tone="muted" />
                ) : (
                  <StatusDot tone={status === "running" ? "working" : "muted"} size={6 * scale} />
                )}
              </View>
              <View style={[disclosureStyles.labels, large && disclosureStyles.stackedLabels]}>
                <Shimmer active={status === "running"} style={disclosureStyles.titleBox}>
                  <Text
                    numberOfLines={expanded ? OPEN_TITLE_LINES : large ? 2 : 1}
                    style={[disclosureStyles.title, { color: theme.text.primary }]}
                  >
                    {title}
                  </Text>
                </Shimmer>
                {stopping ? (
                  <Text
                    numberOfLines={1}
                    style={[disclosureStyles.alert, { color: theme.text.muted }]}
                  >
                    {stopping}
                  </Text>
                ) : alert ? (
                  <Text numberOfLines={1} style={[disclosureStyles.alert, { color: alertColor }]}>
                    {alert}
                  </Text>
                ) : null}
                {summary ? (
                  <Text
                    numberOfLines={1}
                    style={[disclosureStyles.summary, { color: theme.text.muted }]}
                  >
                    {summary}
                  </Text>
                ) : null}
              </View>
              <View style={firstLine}>
                <SFSymbol
                  name={opensElsewhere ? "arrow.up.right" : "chevron.right"}
                  size={10 * scale}
                  weight="semibold"
                  tone="muted"
                  rotation={expanded ? 90 : 0}
                />
              </View>
            </View>
          )}
        </Pressable>
        {expanded && onInspect ? (
          <View style={besideFirstLine}>
            <IconButton
              icon="arrow.up.left.and.arrow.down.right"
              accessibilityLabel="Open in inspector"
              variant="quiet"
              onPress={onInspect}
            />
          </View>
        ) : null}
        {stop ? (
          <View style={besideFirstLine}>
            <IconButton
              icon="stop.fill"
              accessibilityLabel={stop.label}
              variant="quiet"
              loading={stop.stopping}
              onPress={stop.onPress}
            />
          </View>
        ) : null}
      </View>
      {expanded && children ? <View style={disclosureStyles.body}>{children}</View> : null}
    </View>
  );
}

const disclosureStyles = StyleSheet.create({
  stack: {
    marginVertical: -5,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  trigger: {
    flex: 1,
    minWidth: 0,
    minHeight: TARGET,
    // Keeps the first line where it was when a long title unfolds.
    paddingVertical: (TARGET - LINE) / 2,
    alignItems: "flex-start",
  },
  line: {
    maxWidth: "100%",
    minHeight: LINE,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.xs,
    marginHorizontal: -spacing.xs,
    borderRadius: radius.sm,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.sm,
  },
  leading: {
    alignItems: "center",
    flexShrink: 0,
  },
  labels: {
    flexShrink: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "baseline",
    gap: spacing.sm,
  },
  stackedLabels: {
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 0,
  },
  titleBox: {
    flexShrink: 1,
    minWidth: 0,
  },
  title: {
    ...typography.body,
    fontSize: 15,
    lineHeight: 20,
  },
  alert: {
    ...typography.label,
    fontSize: 13,
    lineHeight: 20,
    flexShrink: 0,
  },
  summary: {
    ...typography.body,
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1000,
    minWidth: 0,
  },
  body: {
    paddingBottom: spacing.sm,
    gap: spacing.sm,
  },
  list: {
    marginBottom: spacing.xs,
    paddingLeft: spacing.md,
    borderLeftWidth: 1,
  },
});
