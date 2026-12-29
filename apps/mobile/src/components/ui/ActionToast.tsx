import { useEffect, useState } from "react";
import { Animated, StyleSheet, Text } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { Button } from "./Button";

/** A short-lived message with one action. The owner removes it, and keys each message to fade in. */
export function ActionToast({
  message,
  tone = "default",
  actionLabel,
  actionDisabled = false,
  onAction,
}: {
  readonly message: string;
  readonly tone?: "default" | "error";
  readonly actionLabel: string;
  readonly actionDisabled?: boolean;
  readonly onAction: () => void;
}) {
  const theme = useTheme();
  const [opacity] = useState(() => new Animated.Value(0));

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the native fade
  useEffect(() => {
    const fade = Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: true });
    fade.start();
    return () => fade.stop();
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
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
  },
});
