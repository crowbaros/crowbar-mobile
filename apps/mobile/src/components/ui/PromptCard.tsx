import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { fonts, radius, spacing, useTheme } from "../../design/tokens";
import { SFSymbol, type SymbolTone } from "./NativeControls";
import { CodeBlock, Notice } from "./primitives";

type PromptCardKind = "permission" | "question" | "secret" | "desktop-wait";

const KIND_META: Record<PromptCardKind, { readonly icon: string; readonly tone: SymbolTone }> = {
  permission: { icon: "hand.raised", tone: "warn" },
  question: { icon: "questionmark.circle", tone: "accent" },
  secret: { icon: "lock.shield", tone: "agent" },
  "desktop-wait": { icon: "desktopcomputer", tone: "warn" },
};

export function PromptCard({
  kind,
  eyebrow,
  title,
  subtitle,
  detail,
  error,
  children,
  actions,
}: {
  readonly kind: PromptCardKind;
  readonly eyebrow?: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly detail?: string;
  readonly error?: string;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}) {
  const theme = useTheme();
  const meta = KIND_META[kind];
  const cardBg =
    kind === "desktop-wait"
      ? theme.bg.warnSurface
      : theme.mode === "Light"
        ? theme.bg.elevated
        : theme.bg.surface;

  return (
    <View
      style={[
        promptStyles.card,
        {
          backgroundColor: cardBg,
          borderColor: kind === "desktop-wait" ? theme.status.warn : theme.border.subtle,
        },
      ]}
    >
      <View style={promptStyles.header}>
        <View style={promptStyles.iconBox}>
          <SFSymbol name={meta.icon} size={18} weight="semibold" tone={meta.tone} />
        </View>
        <View style={promptStyles.headerText}>
          {eyebrow ? (
            <Text style={[promptStyles.eyebrow, { color: theme.text.muted }]}>{eyebrow}</Text>
          ) : null}
          <Text style={[promptStyles.title, { color: theme.text.primary }]}>{title}</Text>
          {subtitle ? (
            <Text style={[promptStyles.subtitle, { color: theme.text.muted }]}>{subtitle}</Text>
          ) : null}
        </View>
      </View>
      {detail ? <CodeBlock inset>{detail}</CodeBlock> : null}
      {children ? <View style={promptStyles.body}>{children}</View> : null}
      {error ? <Notice text={error} tone="error" /> : null}
      {actions ? <View style={promptStyles.actions}>{actions}</View> : null}
    </View>
  );
}

const promptStyles = StyleSheet.create({
  card: {
    borderRadius: radius.lg,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
  },
  iconBox: {
    paddingTop: 2,
    flexShrink: 0,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  eyebrow: {
    fontFamily: fonts.label,
    fontSize: 12,
    lineHeight: 16,
  },
  title: {
    fontFamily: fonts.label,
    fontSize: 16,
    lineHeight: 22,
  },
  subtitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 20,
  },
  body: {
    gap: spacing.sm,
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: spacing.sm,
  },
});
