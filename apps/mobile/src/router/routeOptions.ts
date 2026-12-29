import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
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
  options: {
    readonly title?: string;
    /** Shares of the screen's height where the sheet can rest, lowest first. */
    readonly detents?: number[];
  } = {},
): NativeStackNavigationOptions {
  return {
    ...(options.detents
      ? {
          presentation: "formSheet",
          sheetAllowedDetents: options.detents,
          sheetGrabberVisible: true,
        }
      : { presentation: "modal" }),
    headerBackVisible: false,
    ...(options.title === undefined ? {} : { title: options.title }),
  };
}

export function modalRoute(
  options: {
    readonly title?: string;
    readonly dismissible?: boolean;
  } = {},
): NativeStackNavigationOptions {
  return {
    presentation: options.dismissible === false ? "card" : "modal",
    headerBackVisible: false,
    ...(options.title === undefined ? {} : { title: options.title }),
  };
}
