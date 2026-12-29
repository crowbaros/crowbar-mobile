import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

/** Listens once for the life of the app, so what mounts later is right from its first frame. */
function setting(
  event: "reduceTransparencyChanged" | "reduceMotionChanged",
  read: () => Promise<boolean>,
) {
  let current: boolean | undefined;
  const readers = new Set<() => void>();
  function set(on: boolean) {
    current = on;
    for (const changed of readers) changed();
  }
  AccessibilityInfo.addEventListener(event, set);
  // A change that came in meanwhile is newer than what this read.
  void read().then((on) => {
    if (current === undefined) set(on);
  });
  function subscribe(changed: () => void) {
    readers.add(changed);
    return () => void readers.delete(changed);
  }
  return () => useSyncExternalStore(subscribe, () => current ?? false);
}

export const useReduceTransparency = setting("reduceTransparencyChanged", () =>
  AccessibilityInfo.isReduceTransparencyEnabled(),
);
export const useReduceMotion = setting("reduceMotionChanged", () =>
  AccessibilityInfo.isReduceMotionEnabled(),
);
