import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

function setting(
  event: "reduceTransparencyChanged" | "reduceMotionChanged",
  read: () => Promise<boolean>,
) {
  let current = false;
  const subscribe = (changed: () => void) => {
    const set = (on: boolean) => {
      if (on === current) return;
      current = on;
      changed();
    };
    const listener = AccessibilityInfo.addEventListener(event, set);
    void read().then(set);
    return () => listener.remove();
  };
  return () => useSyncExternalStore(subscribe, () => current);
}

export const useReduceTransparency = setting("reduceTransparencyChanged", () =>
  AccessibilityInfo.isReduceTransparencyEnabled(),
);
export const useReduceMotion = setting("reduceMotionChanged", () =>
  AccessibilityInfo.isReduceMotionEnabled(),
);
