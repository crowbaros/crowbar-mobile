import { type ReactNode } from "react";
import {
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import { radius, spacing, typography, useTheme, type ThemeTokens } from "../../design/tokens";
import { createClipboard } from "./clipboard";

export type SymbolTone =
  | "primary"
  | "muted"
  | "accent"
  | "agent"
  | "onAccent"
  | "onDanger"
  | "live"
  | "warn"
  | "danger"
  | "added";

export type SymbolWeight = "regular" | "medium" | "semibold" | "bold";

export type MenuItem = {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly icon?: string;
  readonly selected?: boolean;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly section?: string;
};

type NativeSymbolProps = ViewProps & {
  name: string;
  size: number;
  weight: SymbolWeight;
  color: string;
  rotation: number;
};

type NativeSegmentedProps = ViewProps & {
  labels: string[];
  selectedIndex: number;
  trackColor: string;
  selectedColor: string;
  textColor: string;
  mutedColor: string;
  appearance: "light" | "dark";
  disabled: boolean;
  onSelectionChange: (event: NativeSyntheticEvent<{ index: number }>) => void;
};

type NativeMenuButtonProps = ViewProps & {
  menuTitle?: string;
  items: readonly MenuItem[];
  appearance: "light" | "dark";
  disabled: boolean;
  accessibilityLabelText: string;
  heading?: boolean;
  onSelect: (event: NativeSyntheticEvent<{ id: string }>) => void;
  children?: ReactNode;
};

const nativeUI =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<{
        prepareSearchField?: (placeholderColor: string) => Promise<void>;
        copyText?: (text: string, expectedChanges: number | null) => Promise<number | null>;
        clipboardChanges?: () => number;
      }>("CrowbarNativeUI")
    : null;

export const hasNativeUI = nativeUI != null;

/** Gives every installed native search field a readable placeholder and a full-height target. */
export function prepareSearchField(placeholderColor: string) {
  void nativeUI?.prepareSearchField?.(placeholderColor);
}

export const clipboard = createClipboard(nativeUI);

const NativeSymbol = hasNativeUI
  ? requireNativeView<NativeSymbolProps>("CrowbarNativeUI", "Symbol")
  : null;
const NativeSegmentedControl = hasNativeUI
  ? requireNativeView<NativeSegmentedProps>("CrowbarNativeUI", "SegmentedControl")
  : null;
const NativeSelectionMenu = hasNativeUI
  ? requireNativeView<
      ViewProps & {
        title: string;
        quoteTitle: string;
        onSelect: () => void;
        onQuote: (event: NativeSyntheticEvent<{ text: string }>) => void;
      }
    >("CrowbarNativeUI", "SelectionMenu")
  : null;
const NativeMenuButton = hasNativeUI
  ? requireNativeView<NativeMenuButtonProps>("CrowbarNativeUI", "MenuButton")
  : null;

function resolveSymbolColor(theme: ThemeTokens, tone: SymbolTone): string {
  switch (tone) {
    case "muted":
      return theme.text.muted;
    case "accent":
      return theme.accent;
    case "agent":
      return theme.agent;
    case "onAccent":
      return theme.text.onAccent;
    case "onDanger":
      return theme.text.onDanger;
    case "live":
      return theme.status.live;
    case "warn":
      return theme.status.warn;
    case "danger":
      return theme.status.danger;
    case "added":
      return theme.diff.added;
    default:
      return theme.text.primary;
  }
}

const FALLBACK_GLYPHS: Record<string, string> = {
  "arrow.up": "↑",
  "stop.fill": "■",
  "chevron.right": "›",
  "chevron.down": "⌄",
  "chevron.up.chevron.down": "↕",
  checkmark: "✓",
  "checkmark.circle": "✓",
  "checkmark.circle.fill": "●",
  circle: "○",
  "ellipsis.circle": "⋯",
  ellipsis: "⋯",
  "exclamationmark.circle": "!",
  "exclamationmark.triangle": "!",
  "info.circle": "i",
  "lock.shield": "⛨",
  "hand.raised": "✋",
  "questionmark.circle": "?",
  desktopcomputer: "▣",
};

export function SFSymbol({
  name,
  size = 16,
  weight = "medium",
  tone = "primary",
  rotation = 0,
}: {
  readonly name: string;
  readonly size?: number;
  readonly weight?: SymbolWeight;
  readonly tone?: SymbolTone;
  /** Degrees. The symbol turns in place when this changes, unless Reduce Motion is on. */
  readonly rotation?: number;
}) {
  const theme = useTheme();
  const color = resolveSymbolColor(theme, tone);
  if (NativeSymbol) {
    return (
      <NativeSymbol
        name={name}
        size={size}
        weight={weight}
        color={color}
        rotation={rotation}
        // UIKit names symbols by their picture, such as "close", and the text beside one says what it means.
        accessibilityElementsHidden
        style={{ width: size + 2, height: size + 2 }}
      />
    );
  }
  return (
    <Text
      accessible={false}
      style={{
        color,
        fontSize: Math.max(12, size),
        lineHeight: size + 4,
        ...typography.label,
        textAlign: "center",
        minWidth: size,
        transform: [{ rotate: `${rotation}deg` }],
      }}
    >
      {FALLBACK_GLYPHS[name] ?? "•"}
    </Text>
  );
}

export function SegmentedControl<Value extends string>({
  options,
  value,
  onChange,
  disabled = false,
}: {
  readonly options: readonly { readonly value: Value; readonly label: string }[];
  readonly value: Value;
  readonly onChange: (value: Value) => void;
  readonly disabled?: boolean;
}) {
  const theme = useTheme();
  const selectedIndex = options.findIndex((option) => option.value === value);

  if (NativeSegmentedControl) {
    return (
      <NativeSegmentedControl
        labels={options.map((option) => option.label)}
        selectedIndex={selectedIndex}
        trackColor={theme.bg.surface}
        selectedColor={theme.bg.elevated}
        textColor={theme.text.primary}
        mutedColor={theme.text.muted}
        appearance={theme.mode === "Dark" ? "dark" : "light"}
        disabled={disabled}
        onSelectionChange={({ nativeEvent }) => {
          const picked = options[nativeEvent.index];
          if (picked && picked.value !== value) onChange(picked.value);
        }}
        style={[nativeStyles.segmented, disabled && nativeStyles.disabledHost]}
      />
    );
  }

  return (
    <View
      accessibilityRole="tablist"
      style={[
        nativeStyles.fallbackTrack,
        {
          backgroundColor: theme.bg.surface,
          borderColor: theme.border.subtle,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => {
              if (!selected) onChange(option.value);
            }}
            style={[
              nativeStyles.fallbackSegment,
              selected && { backgroundColor: theme.bg.elevated },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                nativeStyles.fallbackLabel,
                { color: selected ? theme.text.primary : theme.text.muted },
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function MenuTrigger({
  menuTitle,
  items,
  onSelect,
  disabled = false,
  accessibilityLabel,
  heading = false,
  children,
}: {
  readonly menuTitle?: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly disabled?: boolean;
  readonly accessibilityLabel: string;
  readonly heading?: boolean;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const isDisabled = disabled || items.length === 0;

  if (NativeMenuButton) {
    return (
      <NativeMenuButton
        menuTitle={menuTitle}
        items={items}
        appearance={theme.mode === "Dark" ? "dark" : "light"}
        disabled={isDisabled}
        accessibilityLabelText={accessibilityLabel}
        heading={heading}
        onSelect={({ nativeEvent }) => onSelect(nativeEvent.id)}
        style={[nativeStyles.menuHost, isDisabled && nativeStyles.disabledHost]}
      >
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
        >
          {children}
        </View>
      </NativeMenuButton>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: isDisabled }}
      disabled={isDisabled}
      onPress={() => {
        Alert.alert(menuTitle ?? accessibilityLabel, undefined, [
          ...items
            .filter((item) => !item.disabled)
            .map((item) => ({
              text: item.selected ? `✓ ${item.title}` : item.title,
              style: item.destructive ? ("destructive" as const) : ("default" as const),
              onPress: () => onSelect(item.id),
            })),
          { text: "Cancel", style: "cancel" },
        ]);
      }}
      style={({ pressed }) => [
        nativeStyles.menuHost,
        { opacity: isDisabled ? 0.45 : pressed ? 0.72 : 1 },
      ]}
    >
      {children}
    </Pressable>
  );
}

/** Offers more in the menu that iOS shows for text selected inside `children`. */
export function SelectionMenu({
  title,
  onSelect,
  onQuote,
  children,
}: {
  /** For all of the text. Empty leaves it out. */
  readonly title: string;
  readonly onSelect: () => void;
  /** Gets the selected passage. */
  readonly onQuote?: (text: string) => void;
  readonly children: ReactNode;
}) {
  if (!NativeSelectionMenu) return children;
  return (
    <NativeSelectionMenu
      title={title}
      quoteTitle={onQuote ? "Quote" : ""}
      onSelect={onSelect}
      onQuote={({ nativeEvent }) => onQuote?.(nativeEvent.text)}
    >
      {children}
    </NativeSelectionMenu>
  );
}

export function MenuPill({
  label,
  icon,
  menuTitle,
  items,
  onSelect,
  disabled = false,
  tone = "default",
  accessibilityLabel,
}: {
  readonly label: string;
  readonly icon?: string;
  readonly menuTitle?: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly disabled?: boolean;
  readonly tone?: "default" | "accent" | "warn";
  readonly accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const pillBg =
    tone === "accent"
      ? theme.bg.accentSurface
      : tone === "warn"
        ? theme.bg.warnSurface
        : theme.bg.surface;
  const textColor =
    tone === "accent" ? theme.accent : tone === "warn" ? theme.status.warn : theme.text.primary;
  const iconTone: SymbolTone = tone === "accent" ? "accent" : tone === "warn" ? "warn" : "muted";

  return (
    <MenuTrigger
      menuTitle={menuTitle}
      items={items}
      onSelect={onSelect}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel ?? (menuTitle ? `${menuTitle}, ${label}` : label)}
    >
      <View style={nativeStyles.pillHitArea}>
        <View
          style={[
            nativeStyles.pillVisual,
            { backgroundColor: pillBg, borderColor: theme.border.subtle },
            { maxWidth: Math.min(184 * Math.max(1, fontScale), 240) },
          ]}
        >
          {icon && <SFSymbol name={icon} size={13} weight="semibold" tone={iconTone} />}
          <Text numberOfLines={1} style={[nativeStyles.pillLabel, { color: textColor }]}>
            {label}
          </Text>
          <SFSymbol name="chevron.up.chevron.down" size={10} weight="semibold" tone="muted" />
        </View>
      </View>
    </MenuTrigger>
  );
}

export function HeaderMenuButton({
  icon = "ellipsis.circle",
  accessibilityLabel,
  menuTitle,
  items,
  onSelect,
  disabled = false,
}: {
  readonly icon?: string;
  readonly accessibilityLabel: string;
  readonly menuTitle?: string;
  readonly items: readonly MenuItem[];
  readonly onSelect: (id: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <MenuTrigger
      menuTitle={menuTitle}
      items={items}
      onSelect={onSelect}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
    >
      <View style={nativeStyles.headerIconBox}>
        <SFSymbol name={icon} size={20} weight="medium" tone="accent" />
      </View>
    </MenuTrigger>
  );
}

const nativeStyles = StyleSheet.create({
  segmented: {
    height: 44,
    width: "100%",
  },
  fallbackTrack: {
    flexDirection: "row",
    minHeight: 44,
    padding: 3,
    borderRadius: radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    gap: 3,
  },
  fallbackSegment: {
    flex: 1,
    minHeight: 38,
    borderRadius: radius.sm,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  fallbackLabel: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 18,
  },
  menuHost: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: "center",
  },
  disabledHost: {
    opacity: 0.45,
  },
  pillHitArea: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: "center",
  },
  pillVisual: {
    minHeight: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs + 2,
  },
  pillLabel: {
    ...typography.label,
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
  headerIconBox: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
});
