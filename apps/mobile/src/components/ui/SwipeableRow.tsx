import { createContext, type ReactNode } from "react";
import type {
  AccessibilityActionEvent,
  AccessibilityActionInfo,
  NativeSyntheticEvent,
  ViewProps,
} from "react-native";
import { requireNativeView } from "expo";
import { useTheme } from "../../design/tokens";
import { hasNativeUI, type MenuItem } from "./NativeControls";

export type SwipeAction = {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly tone: "accent" | "neutral" | "danger";
  readonly onPress: () => void;
};

type SwipeAccessibilityProps = {
  readonly accessibilityActions: ReadonlyArray<AccessibilityActionInfo>;
  readonly onAccessibilityAction: (event: AccessibilityActionEvent) => void;
};

export const SwipeAccessibilityContext = createContext<SwipeAccessibilityProps | null>(null);

type NativeSwipeRowProps = ViewProps & {
  actions: readonly {
    readonly id: string;
    readonly label: string;
    readonly icon: string;
    readonly background: string;
    readonly foreground: string;
  }[];
  menuItems: readonly MenuItem[];
  previewColor: string;
  appearance: "light" | "dark";
  disabled: boolean;
  onAction: (event: NativeSyntheticEvent<{ id: string }>) => void;
  onMenuSelect: (event: NativeSyntheticEvent<{ id: string }>) => void;
  children?: ReactNode;
};

const NativeSwipeRow = hasNativeUI
  ? requireNativeView<NativeSwipeRowProps>("CrowbarNativeUI", "SwipeRow")
  : null;

const NO_MENU: readonly MenuItem[] = [];

/** The last action sits at the edge and is the one a full swipe performs. */
export function SwipeableRow({
  actions,
  menuItems = NO_MENU,
  onMenuSelect,
  disabled = false,
  children,
}: {
  readonly actions: readonly SwipeAction[];
  readonly menuItems?: readonly MenuItem[];
  readonly onMenuSelect?: (id: string) => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  const theme = useTheme();

  function perform(id: string) {
    const action = actions.find((item) => item.id === id);
    if (action) action.onPress();
    else onMenuSelect?.(id);
  }

  const swipeIds = new Set(actions.map((action) => action.id));
  const accessibility: SwipeAccessibilityProps | null = disabled
    ? null
    : {
        accessibilityActions: [
          ...actions.map(({ id, label }) => ({ name: id, label })),
          ...menuItems
            .filter((item) => !item.disabled && !swipeIds.has(item.id))
            .map(({ id, title }) => ({ name: id, label: title })),
        ],
        onAccessibilityAction: ({ nativeEvent }) => perform(nativeEvent.actionName),
      };
  const content = (
    <SwipeAccessibilityContext.Provider value={accessibility}>
      {children}
    </SwipeAccessibilityContext.Provider>
  );

  if (!NativeSwipeRow) return content;
  return (
    <NativeSwipeRow
      actions={actions.map(({ id, label, icon, tone }) => ({
        id,
        label,
        icon,
        background:
          tone === "danger"
            ? theme.status.danger
            : tone === "accent"
              ? theme.accent
              : theme.bg.pressed,
        foreground:
          tone === "danger"
            ? theme.text.onDanger
            : tone === "accent"
              ? theme.text.onAccent
              : theme.text.primary,
      }))}
      menuItems={menuItems}
      previewColor={theme.mode === "Light" ? theme.bg.elevated : theme.bg.surface}
      appearance={theme.mode === "Dark" ? "dark" : "light"}
      disabled={disabled}
      onAction={({ nativeEvent }) => perform(nativeEvent.id)}
      onMenuSelect={({ nativeEvent }) => onMenuSelect?.(nativeEvent.id)}
    >
      {content}
    </NativeSwipeRow>
  );
}
