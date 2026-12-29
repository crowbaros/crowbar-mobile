import { createContext, useContext, type ReactNode } from "react";
import { View } from "react-native";
import { spacing } from "../../design/tokens";

export const DockRoomContext = createContext(Infinity);

/** The height between the bars and the keyboard, for a part of the dock that has to cap itself. */
export function useDockRoom() {
  return useContext(DockRoomContext);
}

/**
 * What stays above the keyboard on a thread, from top to bottom: what the Agent waits for, what it is
 * doing, and the composer.
 */
export function ComposerDock({ children }: { readonly children: ReactNode }) {
  return <View style={{ gap: spacing.sm }}>{children}</View>;
}
