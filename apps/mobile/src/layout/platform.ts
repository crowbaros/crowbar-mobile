import { AccessibilityInfo, Alert, Platform } from "react-native";

export function defaultDeviceName(): string {
  return Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone";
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
  onConfirm,
}: {
  readonly title: string;
  readonly message?: string;
  readonly defaultValue?: string;
  readonly confirmLabel: string;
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
  );
}
