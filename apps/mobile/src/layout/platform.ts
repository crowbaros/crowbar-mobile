import { AccessibilityInfo, Alert, Dimensions, Platform } from "react-native";
import { classifyWidth } from "./widthClass";

export function defaultDeviceName(): string {
  return Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone";
}

// For replies that outlive the render that asked, whose layout metrics may be stale.
export function windowIsWide(): boolean {
  return classifyWidth(Dimensions.get("window").width) !== "compact";
}

export function announcePoliteHint(message: string): void {
  if (Platform.OS === "ios") {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, {
      queue: true,
    });
  }
}

export function promptForText({
  title,
  message,
  defaultValue,
  confirmLabel,
  appearance,
  onConfirm,
}: {
  readonly title: string;
  readonly message?: string;
  readonly defaultValue?: string;
  readonly confirmLabel: string;
  readonly appearance?: "Light" | "Dark";
  readonly onConfirm: (value: string) => void;
}): void {
  Alert.prompt(
    title,
    message,
    [
      { text: "Cancel", style: "cancel" },
      {
        text: confirmLabel,
        onPress: (value?: string) => {
          const trimmed = value?.trim() ?? "";
          if (trimmed) onConfirm(trimmed);
        },
      },
    ],
    "plain-text",
    defaultValue,
    undefined,
    appearance ? { userInterfaceStyle: appearance === "Dark" ? "dark" : "light" } : undefined,
  );
}
