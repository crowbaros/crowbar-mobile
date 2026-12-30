import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol, type SymbolTone } from "./NativeControls";

type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive";

export function Button({
  title,
  onPress,
  variant = "secondary",
  size = "regular",
  icon,
  disabled = false,
  loading = false,
  fullWidth = false,
  inSheet = false,
  inText = false,
  accessibilityLabel,
}: {
  readonly title: string;
  readonly onPress: () => void;
  readonly variant?: ButtonVariant;
  readonly size?: "regular" | "compact";
  readonly icon?: string;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly fullWidth?: boolean;
  /** iOS draws a sheet that rests below the top a little smaller, and the target with it. */
  readonly inSheet?: boolean;
  /** Starts where the text above it does. For a `ghost` that is `compact`. */
  readonly inText?: boolean;
  readonly accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled || loading;

  const backgroundColor =
    variant === "primary"
      ? disabled
        ? theme.bg.surface
        : theme.accent
      : variant === "destructive"
        ? disabled
          ? theme.bg.surface
          : theme.bg.dangerSurface
        : variant === "secondary"
          ? theme.bg.surface
          : "transparent";

  const pressedBackgroundColor = variant === "primary" ? theme.accentPressed : theme.bg.pressed;

  const borderColor =
    variant === "secondary"
      ? theme.border.subtle
      : variant === "destructive" && !disabled
        ? theme.status.danger
        : "transparent";

  const textColor = disabled
    ? theme.text.muted
    : variant === "primary"
      ? theme.text.onAccent
      : variant === "destructive"
        ? theme.status.danger
        : variant === "ghost"
          ? theme.accent
          : theme.text.primary;

  const iconTone: SymbolTone = disabled
    ? "muted"
    : variant === "primary"
      ? "onAccent"
      : variant === "destructive"
        ? "danger"
        : variant === "ghost"
          ? "accent"
          : "primary";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={({ pressed }) => [
        buttonStyles.base,
        size === "compact" ? buttonStyles.compact : buttonStyles.regular,
        fullWidth && buttonStyles.fullWidth,
        inSheet && buttonStyles.inSheet,
        inText && buttonStyles.inText,
        {
          backgroundColor: pressed && !isDisabled ? pressedBackgroundColor : backgroundColor,
          borderColor,
          borderWidth:
            variant === "secondary" || variant === "destructive" ? StyleSheet.hairlineWidth : 0,
          outlineColor: theme.focus,
          outlineWidth: focused ? 2 : 0,
          outlineOffset: 2,
          opacity: disabled && variant === "ghost" ? 0.55 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : icon ? (
        <SFSymbol
          name={icon}
          size={size === "compact" ? 14 : 16}
          weight="semibold"
          tone={iconTone}
        />
      ) : null}
      <Text
        style={[
          size === "compact" ? buttonStyles.compactLabel : buttonStyles.label,
          inText && buttonStyles.inTextLabel,
          { color: textColor },
        ]}
      >
        {title}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  accessibilityLabel,
  onPress,
  variant = "plain",
  disabled = false,
  loading = false,
  inSheet = false,
}: {
  readonly icon: string;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly variant?: "plain" | "quiet" | "tonal" | "primary" | "danger";
  readonly disabled?: boolean;
  readonly loading?: boolean;
  /** UIKit draws a sheet that is not at full height a little smaller, and its targets with it. */
  readonly inSheet?: boolean;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled || loading;

  const bare = variant === "plain" || variant === "quiet";

  const circleBg = bare
    ? "transparent"
    : variant === "primary"
      ? disabled
        ? theme.bg.surface
        : theme.accent
      : variant === "danger"
        ? disabled
          ? theme.bg.surface
          : theme.status.danger
        : theme.bg.surface;

  const pressedCircleBg =
    variant === "primary"
      ? theme.accentPressed
      : variant === "danger"
        ? theme.status.danger
        : theme.bg.pressed;

  const iconTone: SymbolTone = disabled
    ? "muted"
    : variant === "primary"
      ? "onAccent"
      : variant === "danger"
        ? "onDanger"
        : variant === "plain"
          ? "accent"
          : variant === "quiet"
            ? "muted"
            : "primary";

  const spinnerColor = disabled
    ? theme.text.muted
    : variant === "primary"
      ? theme.text.onAccent
      : variant === "danger"
        ? theme.text.onDanger
        : variant === "plain"
          ? theme.accent
          : theme.text.primary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={({ pressed }) => [
        buttonStyles.iconHitArea,
        inSheet && buttonStyles.sheetHitArea,
        {
          outlineColor: theme.focus,
          outlineWidth: focused ? 2 : 0,
          outlineOffset: 2,
          opacity: pressed && !isDisabled && variant === "danger" ? 0.85 : 1,
        },
      ]}
    >
      {({ pressed }) => (
        <View
          style={[
            bare ? buttonStyles.iconPlain : buttonStyles.iconCircle,
            {
              backgroundColor: pressed && !isDisabled ? pressedCircleBg : circleBg,
            },
          ]}
        >
          {loading ? (
            <ActivityIndicator size="small" color={spinnerColor} />
          ) : (
            <SFSymbol
              name={icon}
              size={variant === "plain" ? 20 : variant === "quiet" ? 14 : 16}
              weight={bare ? "medium" : "semibold"}
              tone={iconTone}
            />
          )}
        </View>
      )}
    </Pressable>
  );
}

const buttonStyles = StyleSheet.create({
  base: {
    minHeight: 44,
    borderRadius: radius.md,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    flexShrink: 1,
  },
  inSheet: { minHeight: 47 },
  regular: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  compact: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  fullWidth: {
    width: "100%",
  },
  inText: {
    alignSelf: "flex-start",
    marginLeft: -spacing.md,
  },
  inTextLabel: { textAlign: "left" },
  label: {
    ...typography.label,
    fontSize: 15,
    lineHeight: 20,
    flexShrink: 1,
    textAlign: "center",
  },
  compactLabel: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 18,
    flexShrink: 1,
    textAlign: "center",
  },
  iconHitArea: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  sheetHitArea: { width: 47, height: 47 },
  iconPlain: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
