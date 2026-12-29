import type {
  NativeStackHeaderItemButton,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { IconButton } from "../components/ui";

type BarIcon = Extract<NonNullable<NativeStackHeaderItemButton["icon"]>, { type: "sfSymbol" }>;

export type HeaderAction = {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

/**
 * Trailing bar items: one button each where there is room, one UIMenu where there is not. They are
 * UIKit's own items because react-native-screens squeezes a React view in the bar beside an
 * inspector column: it subtracts the width of both side columns twice.
 */
export function headerActions(
  actions: readonly HeaderAction[],
  { collapsed, menuLabel }: { readonly collapsed: boolean; readonly menuLabel: string },
): Pick<NativeStackNavigationOptions, "unstable_headerRightItems"> {
  if (actions.length === 0) return { unstable_headerRightItems: undefined };
  const items = actions.map(({ label, icon, disabled, onPress }) => ({
    label,
    icon: { type: "sfSymbol" as const, name: icon as BarIcon["name"] },
    disabled,
    onPress,
  }));
  if (collapsed) {
    return {
      unstable_headerRightItems: ({ tintColor }) => [
        {
          type: "menu",
          tintColor,
          label: menuLabel,
          accessibilityLabel: menuLabel,
          icon: { type: "sfSymbol", name: "ellipsis" },
          disabled: actions.every((action) => action.disabled),
          menu: { items: items.map((item) => ({ ...item, type: "action" })) },
        },
      ],
    };
  }
  return {
    unstable_headerRightItems: ({ tintColor }) =>
      items.map((item) => ({
        ...item,
        type: "button",
        tintColor,
        accessibilityLabel: item.label,
      })),
  };
}

export function sidebarToggle(
  toggle: (() => void) | undefined,
): Pick<NativeStackNavigationOptions, "headerLeft"> {
  return {
    headerLeft: toggle
      ? () => (
          <IconButton
            icon="sidebar.left"
            accessibilityLabel="Toggle sidebar"
            variant="plain"
            onPress={toggle}
          />
        )
      : undefined,
  };
}
