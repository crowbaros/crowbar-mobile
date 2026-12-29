import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  LayoutAnimation,
  View,
  type GestureResponderEvent,
  type KeyboardEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { spacing } from "../../design/tokens";
import { styles } from "./primitives";

const HIDDEN = Infinity;

// UIKit's keyboard spring covers most of its distance in half the duration it reports. React
// Native's own "keyboard" curve is linear over all of it, which leaves the composer behind.
const MOVING_SHARE = 0.56;

const KeyboardDragContext = createContext<(fingerY: number) => void>(() => {});

/**
 * Where the keyboard's top edge is on screen. UIKit reports it only at rest, so while a scroll
 * view drags the keyboard down it comes from the finger, which UIKit keeps the edge under.
 */
function useKeyboardTop() {
  const rest = useRef(HIDDEN);
  const shown = useRef(HIDDEN);
  const [top, setTop] = useState(HIDDEN);

  function show(next: number) {
    if (shown.current === next) return false;
    shown.current = next;
    setTop(next);
    return true;
  }

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- follow the system keyboard
  useEffect(() => {
    let frame = 0;
    function settle(next: number, { duration }: KeyboardEvent) {
      rest.current = next;
      cancelAnimationFrame(frame);
      // The next commit to mount takes the animation. Focus changes the field just before this, so
      // without the wait that commit could take it and the composer would jump.
      frame = requestAnimationFrame(() => {
        if (!show(next) || !duration) return;
        const moving = duration * MOVING_SHARE;
        LayoutAnimation.configureNext({
          duration: moving,
          update: { duration: moving, type: "easeOut" },
        });
      });
    }
    const listeners = [
      // With cross-fade transitions UIKit can report the edge at zero.
      Keyboard.addListener("keyboardWillShow", (event) =>
        settle(event.endCoordinates.screenY || HIDDEN, event),
      ),
      Keyboard.addListener("keyboardWillHide", (event) => settle(HIDDEN, event)),
    ];
    return () => {
      cancelAnimationFrame(frame);
      listeners.forEach((listener) => listener.remove());
    };
  }, []);

  function drag(fingerY: number) {
    if (rest.current !== HIDDEN) show(Math.max(rest.current, fingerY));
  }

  return { top, drag };
}

/** Keeps its content, and a docked composer at the bottom of it, above the keyboard. */
export function KeyboardPage({
  headerOffset,
  children,
}: {
  headerOffset: number;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { top, drag } = useKeyboardTop();
  const [height, setHeight] = useState(0);
  const covered = Math.max(0, headerOffset + height + spacing.sm - top);
  return (
    <View
      style={{
        flex: 1,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <KeyboardDragContext.Provider value={drag}>
        <View
          onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
          style={[
            styles.page,
            {
              paddingTop: spacing.sm,
              paddingBottom: covered,
              flex: 1,
              gap: spacing.sm,
            },
          ]}
        >
          {children}
        </View>
      </KeyboardDragContext.Provider>
    </View>
  );
}

/** For a scroll view that dismisses the keyboard interactively inside a `KeyboardPage`. */
export function useKeyboardDrag() {
  const drag = useContext(KeyboardDragContext);
  const dragging = useRef(false);
  return {
    onScrollBeginDrag() {
      dragging.current = true;
    },
    onScrollEndDrag() {
      dragging.current = false;
    },
    onTouchMove(event: GestureResponderEvent) {
      if (dragging.current) drag(event.nativeEvent.pageY);
    },
  };
}
