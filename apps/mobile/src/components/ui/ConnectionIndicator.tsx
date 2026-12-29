import { useEffect, useState, type ReactNode } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { spacing, typography, useTheme } from "../../design/tokens";
import { MenuTrigger, SFSymbol, type MenuItem } from "./NativeControls";
import { StatusDot } from "./StatusBadge";

type ConnectionTone = "live" | "muted" | "warn" | "danger";

const MIN_TARGET = 44;
const BAR_BUTTON_WIDTH = 48;
const BAR_MARGINS = 48;
const MAX_WIDTH = 420;
const BOTH_FIT_WIDTH = 240;
const MAX_FONT_SCALE = 1.15;

function FadeIn({ children }: { readonly children: ReactNode }) {
  const [opacity] = useState(() => new Animated.Value(0));
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- drive the native fade when a new status appears
  useEffect(() => {
    const fade = Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [opacity]);
  return <Animated.View style={[indicatorStyles.status, { opacity }]}>{children}</Animated.View>;
}

export function ConnectionIndicator({
  title,
  machine,
  status,
  tone,
  accessibilityLabel,
  menuTitle,
  items,
  onSelect,
  align = "center",
  barButtons = 2,
}: {
  readonly title: string;
  readonly machine: string;
  readonly status?: string;
  readonly tone: ConnectionTone;
  readonly accessibilityLabel: string;
  readonly menuTitle: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  /** `leading` keeps the title in place where UIKit would shift it to fit a changing status. */
  readonly align?: "center" | "leading";
  /** How many buttons share the bar, so a long title stops short of them. */
  readonly barButtons?: number;
}) {
  const theme = useTheme();
  // The nearest safe area provider is the column's, so this follows the column and not the window.
  const { width } = useSafeAreaFrame();
  const { left, right } = useSafeAreaInsets();
  const room = Math.max(
    MIN_TARGET,
    width - left - right - BAR_MARGINS - barButtons * BAR_BUTTON_WIDTH,
  );
  // A narrow column drops the name before it squeezes the status. The menu still has both.
  const showMachine = !status || room >= BOTH_FIT_WIDTH;
  const statusColor =
    tone === "warn"
      ? theme.status.warn
      : tone === "danger"
        ? theme.status.danger
        : theme.text.muted;
  return (
    <View
      style={[
        indicatorStyles.host,
        align === "leading" ? { width: room } : { maxWidth: Math.min(MAX_WIDTH, room) },
      ]}
    >
      <MenuTrigger
        menuTitle={menuTitle}
        items={items}
        onSelect={onSelect}
        accessibilityLabel={accessibilityLabel}
        heading
      >
        <View style={[indicatorStyles.content, align === "leading" && indicatorStyles.leading]}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[indicatorStyles.title, { color: theme.text.primary }]}
          >
            {title}
          </Text>
          <View style={indicatorStyles.detail}>
            <StatusDot tone={tone} size={6} />
            {showMachine ? (
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={MAX_FONT_SCALE}
                style={[indicatorStyles.machine, { color: theme.text.muted }]}
              >
                {machine}
              </Text>
            ) : null}
            {status ? (
              <FadeIn key={status}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={MAX_FONT_SCALE}
                  style={[indicatorStyles.statusText, { color: statusColor }]}
                >
                  {showMachine ? `·  ${status}` : status}
                </Text>
              </FadeIn>
            ) : null}
            <SFSymbol name="chevron.down" size={8} weight="semibold" tone="muted" />
          </View>
        </View>
      </MenuTrigger>
    </View>
  );
}

const indicatorStyles = StyleSheet.create({
  host: { flexShrink: 1 },
  content: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.xs,
  },
  leading: { alignItems: "flex-start" },
  title: { ...typography.bold, fontSize: 16, lineHeight: 20 },
  detail: { flexDirection: "row", alignItems: "center", gap: spacing.xs, maxWidth: "100%" },
  machine: { ...typography.body, fontSize: 12, lineHeight: 16, flexShrink: 10 },
  status: { flexShrink: 1 },
  statusText: { ...typography.label, fontSize: 12, lineHeight: 16 },
});
