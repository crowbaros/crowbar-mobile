import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

function subscribe(listener: () => void) {
  const subscription = AppState.addEventListener("change", listener);
  return () => subscription.remove();
}

const startOfDay = () => new Date().setHours(0, 0, 0, 0);

/** The start of the current day, for times that lose their date only today. */
export function useToday() {
  return useSyncExternalStore(subscribe, startOfDay);
}
