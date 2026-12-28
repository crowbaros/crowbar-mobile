import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { fonts, radius, spacing, useTheme } from "../../design/tokens";
import { Symbol, type SymbolTone } from "./NativeControls";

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
  readonly accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled || loading;

  const backgroundColor =
    variant === "primary"
      ? isDisabled
        ? theme.bg.surface
        : theme.accent
      : variant === "destructive"
        ? isDisabled
          ? theme.bg.surface
          : theme.bg.dangerSurface
        : variant === "secondary"
          ? theme.bg.surface
          : "transparent";

  const borderColor =
    variant === "secondary"
      ? theme.border.subtle
      : variant === "destructive" && !isDisabled
        ? theme.status.danger
        : "transparent";

  const textColor = isDisabled
    ? theme.text.muted
    : variant === "primary"
      ? theme.text.onAccent
      : variant === "destructive"
        ? theme.status.danger
        : variant === "ghost"
          ? theme.accent
          : theme.text.primary;

  const iconTone: SymbolTone = isDisabled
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
        {
          backgroundColor:
            pressed && !isDisabled && variant !== "primary" ? theme.bg.pressed : backgroundColor,
          borderColor,
          borderWidth:
            variant === "secondary" || variant === "destructive" ? StyleSheet.hairlineWidth : 0,
          outlineColor: theme.focus,
          outlineWidth: focused ? 2 : 0,
          outlineOffset: 2,
          opacity: pressed && !isDisabled ? 0.78 : isDisabled && variant === "ghost" ? 0.55 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : icon ? (
        <Symbol name={icon} size={size === "compact" ? 14 : 16} weight="semibold" tone={iconTone} />
      ) : null}
      <Text
        numberOfLines={1}
        style={[
          size === "compact" ? buttonStyles.compactLabel : buttonStyles.label,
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
}: {
  readonly icon: string;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly variant?: "plain" | "tonal" | "primary" | "danger";
  readonly disabled?: boolean;
  readonly loading?: boolean;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const isDisabled = disabled || loading;

  const circleBg =
    variant === "plain"
      ? "transparent"
      : variant === "primary"
        ? isDisabled
          ? theme.bg.surface
          : theme.accent
        : variant === "danger"
          ? isDisabled
            ? theme.bg.surface
            : theme.status.danger
          : theme.bg.surface;

  const iconTone: SymbolTone =
    variant === "primary"
      ? isDisabled
        ? "muted"
        : "onAccent"
      : variant === "danger"
        ? isDisabled
          ? "muted"
          : "onDanger"
        : variant === "plain"
          ? isDisabled
            ? "muted"
            : "accent"
          : isDisabled
            ? "muted"
            : "primary";

  const spinnerColor =
    variant === "primary"
      ? theme.text.onAccent
      : variant === "danger"
        ? theme.text.onDanger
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
        {
          outlineColor: theme.focus,
          outlineWidth: focused ? 2 : 0,
          outlineOffset: 2,
          opacity: pressed && !isDisabled ? 0.72 : 1,
        },
      ]}
    >
      <View
        style={[
          variant === "plain" ? buttonStyles.iconPlain : buttonStyles.iconCircle,
          { backgroundColor: circleBg },
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={spinnerColor} />
        ) : (
          <Symbol
            name={icon}
            size={variant === "plain" ? 20 : 16}
            weight={variant === "plain" ? "medium" : "semibold"}
            tone={iconTone}
          />
        )}
      </View>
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
  label: {
    fontFamily: fonts.label,
    fontSize: 15,
    lineHeight: 20,
  },
  compactLabel: {
    fontFamily: fonts.label,
    fontSize: 14,
    lineHeight: 18,
  },
  iconHitArea: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  iconPlain: {
    width: 34,
    height: 34,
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
