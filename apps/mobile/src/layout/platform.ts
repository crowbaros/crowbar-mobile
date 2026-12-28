import { AccessibilityInfo, Platform } from "react-native";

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
