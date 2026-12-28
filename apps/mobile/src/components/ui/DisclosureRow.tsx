import { useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { fonts, radius, spacing, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";
import { StatusDot } from "./StatusBadge";

type DisclosureStatus = "neutral" | "done" | "running" | "warn" | "error";

const STATUS_ANNOUNCEMENTS: Record<DisclosureStatus, string | undefined> = {
  neutral: undefined,
  done: "Done",
  running: "In progress",
  warn: "Warning",
  error: "Error",
};

export function DisclosureRow({
  title,
  summary,
  status = "neutral",
  expanded,
  disabled = false,
  onPress,
  children,
}: {
  readonly title: string;
  readonly summary?: string;
  readonly status?: DisclosureStatus;
  readonly expanded?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly children?: ReactNode;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const statusText = STATUS_ANNOUNCEMENTS[status];
  const labelParts = [
    title,
    statusText && summary?.toLowerCase() !== statusText.toLowerCase() ? statusText : undefined,
    summary,
  ];

  return (
    <View
      style={[
        disclosureStyles.container,
        expanded && {
          backgroundColor: theme.bg.surface,
          borderColor: theme.border.subtle,
          borderWidth: StyleSheet.hairlineWidth,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelParts.filter(Boolean).join(", ")}
        accessibilityState={{ expanded, disabled }}
        disabled={disabled}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPress={onPress}
        style={({ pressed }) => [
          disclosureStyles.trigger,
          {
            backgroundColor: pressed && !disabled ? theme.bg.pressed : "transparent",
            outlineColor: theme.focus,
            outlineWidth: focused ? 2 : 0,
            outlineOffset: -2,
            opacity: disabled ? 0.5 : 1,
          },
        ]}
      >
        <View style={disclosureStyles.leading}>
          {status === "running" ? (
            <ActivityIndicator size="small" color={theme.agent} />
          ) : status === "done" ? (
            <SFSymbol name="checkmark.circle" size={15} weight="medium" tone="live" />
          ) : status === "warn" ? (
            <SFSymbol name="exclamationmark.triangle" size={15} weight="medium" tone="warn" />
          ) : status === "error" ? (
            <SFSymbol name="exclamationmark.circle" size={15} weight="medium" tone="danger" />
          ) : (
            <StatusDot tone="muted" size={6} />
          )}
        </View>
        <View style={disclosureStyles.labels}>
          <Text numberOfLines={2} style={[disclosureStyles.title, { color: theme.text.primary }]}>
            {title}
          </Text>
          {summary ? (
            <Text numberOfLines={1} style={[disclosureStyles.summary, { color: theme.text.muted }]}>
              {summary}
            </Text>
          ) : null}
        </View>
        <SFSymbol
          name={expanded ? "chevron.down" : "chevron.right"}
          size={12}
          weight="semibold"
          tone="muted"
        />
      </Pressable>
      {expanded && children ? (
        <View style={[disclosureStyles.body, { borderTopColor: theme.border.subtle }]}>
          {children}
        </View>
      ) : null}
    </View>
  );
}

const disclosureStyles = StyleSheet.create({
  container: {
    borderRadius: radius.md,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  trigger: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm + 2,
  },
  leading: {
    width: 18,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  labels: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontFamily: fonts.label,
    fontSize: 14,
    lineHeight: 20,
  },
  summary: {
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
  },
  body: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: spacing.sm,
  },
});
