import { useEffect, useEffectEvent, useState } from "react";
import { AccessibilityInfo, Animated, StyleSheet, Text } from "react-native";
import { fonts, radius, spacing, useTheme } from "../../design/tokens";
import { Button } from "./Button";

const VISIBLE_MS = 6000;
const SCREEN_READER_VISIBLE_MS = 30_000;

/** A short-lived message with one action. Give each message its own key to restart its time. */
export function ActionToast({
  message,
  tone = "default",
  actionLabel,
  actionDisabled = false,
  onAction,
  onExpire,
}: {
  readonly message: string;
  readonly tone?: "default" | "error";
  readonly actionLabel: string;
  readonly actionDisabled?: boolean;
  readonly onAction: () => void;
  readonly onExpire?: () => void;
}) {
  const theme = useTheme();
  const [opacity] = useState(() => new Animated.Value(0));
  const expire = useEffectEvent(() => onExpire?.());

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the fade and the expiry clock, which waits longer under VoiceOver
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    void AccessibilityInfo.isScreenReaderEnabled().then((reading) => {
      if (current) timer = setTimeout(expire, reading ? SCREEN_READER_VISIBLE_MS : VISIBLE_MS);
    });
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [opacity]);

  return (
    <Animated.View
      style={[
        toastStyles.toast,
        {
          opacity,
          backgroundColor: tone === "error" ? theme.bg.dangerSurface : theme.bg.elevated,
          borderColor: tone === "error" ? theme.status.danger : theme.border.strong,
        },
      ]}
    >
      <Text numberOfLines={3} style={[toastStyles.message, { color: theme.text.primary }]}>
        {message}
      </Text>
      <Button
        title={actionLabel}
        variant="ghost"
        size="compact"
        disabled={actionDisabled}
        onPress={onAction}
      />
    </Animated.View>
  );
}

const toastStyles = StyleSheet.create({
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.lg,
    paddingRight: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.lg,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
  message: {
    flex: 1,
    fontFamily: fonts.label,
    fontSize: 14,
    lineHeight: 20,
  },
});
