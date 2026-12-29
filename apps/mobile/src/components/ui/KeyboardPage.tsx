import { useState, type ReactNode } from "react";
import { View, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { useSafeAreaFrame, useSafeAreaInsets } from "react-native-safe-area-context";
import { spacing } from "../../design/tokens";
import { DockContext } from "./ComposerDock";
import { styles } from "./primitives";

type DockPlace = { readonly bottom: number; readonly room: number };

const NativeKeyboardPage = requireNativeView<
  ViewProps & { onDockChange: (event: NativeSyntheticEvent<DockPlace>) => void }
>("CrowbarComposerEditor", "KeyboardPage");

const NativeUnderDock = requireNativeView<
  ViewProps & {
    rest: "start" | "center" | "end";
    followsEnd: boolean;
    onCoveredChange?: (event: NativeSyntheticEvent<{ covered: number }>) => void;
  }
>("CrowbarComposerEditor", "UnderDock");

/**
 * A page that runs down to the bottom edge, with a `ComposerDock` over it that UIKit keeps on the
 * keyboard. A scroll view on it belongs in an `UnderDock`.
 */
export function KeyboardPage({ children }: { readonly children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const frame = useSafeAreaFrame();
  // An estimate for the first frame, before the page has been laid out.
  const [dock, setDock] = useState<DockPlace>({
    bottom: insets.bottom,
    room: frame.height - insets.top - insets.bottom,
  });
  return (
    <DockContext.Provider value={dock}>
      <NativeKeyboardPage
        style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right }}
        onDockChange={({ nativeEvent: { bottom, room } }) => setDock({ bottom, room })}
      >
        <View
          style={[
            styles.page,
            { flex: 1, paddingTop: spacing.sm, paddingBottom: 0, gap: spacing.sm },
          ]}
        >
          {children}
        </View>
      </NativeKeyboardPage>
    </DockContext.Provider>
  );
}

/**
 * Around a scroll view that runs behind the dock. UIKit insets it by what the dock and the keyboard
 * cover and scrolls it along with them.
 */
export function UnderDock({
  rest,
  followsEnd = false,
  onCovered,
  onTouchStart,
  children,
}: {
  /** Where content too short to scroll sits in the room above the dock. */
  readonly rest: "start" | "center" | "end";
  /** Keeps a reader who is at the end there, whatever changes size. */
  readonly followsEnd?: boolean;
  /** How much of the scroll view is covered once the dock and the keyboard have come to rest. */
  readonly onCovered?: (height: number) => void;
  readonly onTouchStart?: () => void;
  readonly children: ReactNode;
}) {
  return (
    <NativeUnderDock
      style={{ flex: 1 }}
      rest={rest}
      followsEnd={followsEnd}
      onTouchStart={onTouchStart}
      onCoveredChange={onCovered && (({ nativeEvent }) => onCovered(nativeEvent.covered))}
    >
      {children}
    </NativeUnderDock>
  );
}
