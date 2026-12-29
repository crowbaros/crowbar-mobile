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
    headerStyle: { backgroundColor: tokens.bg.surface },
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
