import { AccessibilityInfo, LayoutAnimation } from "react-native";

let reduced = false;
void AccessibilityInfo.isReduceMotionEnabled().then((on) => {
  reduced = on;
});
AccessibilityInfo.addEventListener("reduceMotionChanged", (on) => {
  reduced = on;
});

/** Moves what the commit being made changes to its new place, or puts it there at once with Reduce Motion. */
export function glideLayout() {
  if (reduced) return;
  LayoutAnimation.configureNext({
    duration: 240,
    update: { duration: 240, type: "easeInEaseOut" },
  });
}
