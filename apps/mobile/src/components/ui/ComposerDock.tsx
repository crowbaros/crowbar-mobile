import { createContext, useContext, type ReactNode } from "react";
import type { ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { spacing } from "../../design/tokens";

const NativeDock = requireNativeView<ViewProps>("CrowbarComposerEditor", "Dock");

/** Where the dock came to rest, in points from the bottom of the page and from its top. */
export const DockContext = createContext({ bottom: 0, room: Infinity });

/**
 * What floats above the keyboard on a thread, from top to bottom: what the Agent waits for, what it
 * is doing, and the composer. It goes last in a `KeyboardPage`, which moves it with the keyboard.
 */
export function ComposerDock({ children }: { readonly children: ReactNode }) {
  const { bottom } = useContext(DockContext);
  return (
    <NativeDock
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: spacing.lg,
        right: spacing.lg,
        bottom,
        gap: spacing.sm,
      }}
    >
      {children}
    </NativeDock>
  );
}

/** The height between the bars and the keyboard, for a part of the dock that has to cap itself. */
export function useDockRoom() {
  return useContext(DockContext).room;
}
