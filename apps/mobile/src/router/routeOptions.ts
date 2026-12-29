import type {
  NativeStackHeaderItem,
  NativeStackHeaderItemMenuAction,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { typography, type ThemeTokens } from "../design/tokens";

export function baseHeaderOptions(tokens: ThemeTokens): NativeStackNavigationOptions {
  return {
    headerTitleStyle: {
      ...typography.bold,
      color: tokens.text.primary,
    },
    headerTintColor: tokens.accent,
    headerShadowVisible: false,
    headerBackButtonDisplayMode: "minimal",
    headerStyle: { backgroundColor: "transparent" },
  };
}

export function pageRoute(
  options: { readonly title?: string; readonly root?: boolean } = {},
): NativeStackNavigationOptions {
  return {
    presentation: "card",
    ...(options.title === undefined ? {} : { title: options.title }),
    ...(options.root ? { headerBackVisible: false } : {}),
  };
}

export function sheetRoute(
  options: { readonly title?: string } = {},
): NativeStackNavigationOptions {
  return {
    presentation: "modal",
    headerBackVisible: false,
    ...(options.title === undefined ? {} : { title: options.title }),
  };
}

export function modalRoute(
  options: {
    readonly title?: string;
    readonly dismissible?: boolean;
    readonly fullScreen?: boolean;
  } = {},
): NativeStackNavigationOptions {
  return {
    presentation:
      options.dismissible === false ? "card" : options.fullScreen ? "fullScreenModal" : "modal",
    headerBackVisible: false,
    ...(options.title === undefined ? {} : { title: options.title }),
  };
}

type SFSymbolName = Extract<
  NonNullable<NativeStackHeaderItemMenuAction["icon"]>,
  { type: "sfSymbol" }
>["name"];

export type HeaderAction = {
  readonly label: string;
  readonly icon: SFSymbolName;
  readonly disabled?: boolean;
  readonly onPress: () => void;
};

function headerButton({ label, icon, disabled, onPress }: HeaderAction): NativeStackHeaderItem {
  return {
    type: "button",
    label,
    accessibilityLabel: label,
    icon: { type: "sfSymbol", name: icon },
    disabled,
    onPress,
  };
}

/** Trailing bar items: one button each where there is room, one UIMenu where there is not. */
export function headerActions(
  actions: readonly HeaderAction[],
  { collapsed, menuLabel }: { readonly collapsed: boolean; readonly menuLabel: string },
): Pick<NativeStackNavigationOptions, "unstable_headerRightItems"> {
  if (actions.length === 0) return { unstable_headerRightItems: undefined };
  if (!collapsed || actions.length === 1) {
    return { unstable_headerRightItems: () => actions.map(headerButton) };
  }
  return {
    unstable_headerRightItems: () => [
      {
        type: "menu",
        label: menuLabel,
        accessibilityLabel: menuLabel,
        icon: { type: "sfSymbol", name: "ellipsis" },
        menu: {
          items: actions.map(({ label, icon, disabled, onPress }) => ({
            type: "action",
            label,
            icon: { type: "sfSymbol", name: icon },
            disabled,
            onPress,
          })),
        },
      },
    ],
  };
}

export function sidebarToggle(
  toggle: (() => void) | undefined,
): Pick<NativeStackNavigationOptions, "unstable_headerLeftItems"> {
  return {
    unstable_headerLeftItems: toggle
      ? () => [headerButton({ label: "Toggle sidebar", icon: "sidebar.left", onPress: toggle })]
      : undefined,
  };
}

export function cancelButton(
  onPress: () => void,
  disabled: boolean,
): Pick<NativeStackNavigationOptions, "unstable_headerLeftItems"> {
  return {
    unstable_headerLeftItems: () => [{ type: "button", label: "Cancel", disabled, onPress }],
  };
}
