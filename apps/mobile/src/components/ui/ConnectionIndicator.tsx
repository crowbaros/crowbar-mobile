import { useEffect, useState, type ReactNode } from "react";
import { Animated, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { fonts, spacing, useTheme } from "../../design/tokens";
import { MenuTrigger, SFSymbol, type MenuItem } from "./NativeControls";
import { StatusDot } from "./StatusBadge";

type ConnectionTone = "live" | "muted" | "warn" | "danger";

const BAR_ITEMS_WIDTH = 144;
const MAX_WIDTH = 420;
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
}: {
  readonly title: string;
  readonly machine: string;
  readonly status?: string;
  readonly tone: ConnectionTone;
  readonly accessibilityLabel: string;
  readonly menuTitle: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly align?: "center" | "leading";
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const alignItems = align === "center" ? "center" : "flex-start";
  const statusColor =
    tone === "warn"
      ? theme.status.warn
      : tone === "danger"
        ? theme.status.danger
        : theme.text.muted;
  return (
    <View
      style={[indicatorStyles.host, { maxWidth: Math.min(MAX_WIDTH, width - BAR_ITEMS_WIDTH) }]}
    >
      <MenuTrigger
        menuTitle={menuTitle}
        items={items}
        onSelect={onSelect}
        accessibilityLabel={accessibilityLabel}
        heading
      >
        <View style={[indicatorStyles.content, { alignItems }]}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[indicatorStyles.title, { color: theme.text.primary }]}
          >
            {title}
          </Text>
          <View style={indicatorStyles.detail}>
            <StatusDot tone={tone} size={6} />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[indicatorStyles.machine, { color: theme.text.muted }]}
            >
              {machine}
            </Text>
            {status ? (
              <FadeIn key={status}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={MAX_FONT_SCALE}
                  style={[indicatorStyles.statusText, { color: statusColor }]}
                >
                  {`·  ${status}`}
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
  content: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs },
  title: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 20 },
  detail: { flexDirection: "row", alignItems: "center", gap: spacing.xs, maxWidth: "100%" },
  machine: { fontFamily: fonts.body, fontSize: 12, lineHeight: 16, flexShrink: 1 },
  status: { flexShrink: 0 },
  statusText: { fontFamily: fonts.label, fontSize: 12, lineHeight: 16 },
});
