import { createContext, useContext, useState, type ReactNode } from "react";
import { View, type ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { spacing } from "../../design/tokens";

const NativeDock = requireNativeView<ViewProps>("CrowbarComposerEditor", "Dock");

/** Where the dock came to rest, in points from the bottom of the page and from its top. */
export const DockContext = createContext({ bottom: 0, room: Infinity });

/** Whether the composer's menu lies over the rest of the dock. */
export const DockCoverContext = createContext({
  covered: false,
  cover: (_covered: boolean) => {},
});

/**
 * What floats above the keyboard on a thread, from top to bottom: what the Agent waits for, what it
 * is doing, and the composer. It goes last in a `KeyboardPage`, which moves it with the keyboard.
 */
export function ComposerDock({ children }: { readonly children: ReactNode }) {
  const { bottom } = useContext(DockContext);
  const [covered, cover] = useState(false);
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
      <DockCoverContext value={{ covered, cover }}>{children}</DockCoverContext>
    </NativeDock>
  );
}

/**
 * For what the composer's menu lies over. It keeps its place and stays mounted, so the dock doesn't
 * move and nothing in it is lost.
 */
export function useDockCovered(): ViewProps {
  const { covered } = useContext(DockCoverContext);
  if (!covered) return {};
  return { pointerEvents: "none", accessibilityElementsHidden: true, style: { opacity: 0 } };
}

/** A part of the dock above the composer that goes while the composer's menu lies over it. */
export function DockAside({ children }: { readonly children: ReactNode }) {
  return (
    <View pointerEvents="box-none" {...useDockCovered()}>
      {children}
    </View>
  );
}

/** The height between the bars and the keyboard, for a part of the dock that has to cap itself. */
export function useDockRoom() {
  return useContext(DockContext).room;
}
