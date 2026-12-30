import { useEffect } from "react";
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

/** Says a message that came up on screen, once each time it comes up or changes. */
export function useAnnounced(message: string | undefined) {
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- pass a message that came up on screen to VoiceOver
  useEffect(() => {
    if (message) announcePoliteHint(message);
  }, [message]);
}

export function promptForText({
  title,
  message,
  defaultValue,
  confirmLabel,
  allowEmpty = false,
  appearance,
  onConfirm,
}: {
  readonly title: string;
  readonly message?: string;
  readonly defaultValue?: string;
  readonly confirmLabel: string;
  /** Whether confirming nothing means something, such as taking a text away. */
  readonly allowEmpty?: boolean;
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
          if (trimmed || allowEmpty) onConfirm(trimmed);
        },
      },
    ],
    "plain-text",
    defaultValue,
    undefined,
    appearance ? { userInterfaceStyle: appearance === "Dark" ? "dark" : "light" } : undefined,
  );
}
