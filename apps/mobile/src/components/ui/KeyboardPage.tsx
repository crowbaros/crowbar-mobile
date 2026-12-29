import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Dimensions,
  Keyboard,
  LayoutAnimation,
  View,
  type GestureResponderEvent,
  type KeyboardEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { spacing } from "../../design/tokens";
import { DockRoomContext } from "./ComposerDock";
import { styles } from "./primitives";

const HIDDEN = Infinity;

// UIKit's keyboard spring covers most of its distance in half the duration it reports. React
// Native's own "keyboard" curve is linear over all of it, which leaves the composer behind.
const MOVING_SHARE = 0.56;

/** Only a docked keyboard pushes content up. A floating, split or undocked one is moved by hand. */
function dockedTop({ endCoordinates: { screenY, width, height } }: KeyboardEvent) {
  const window = Dimensions.get("window");
  const docked = width >= window.width - 1 && screenY + height >= window.height - 1;
  return docked && screenY < window.height ? screenY : HIDDEN;
}

const KeyboardDragContext = createContext<(fingerY: number) => void>(() => {});

/**
 * Where the keyboard's top edge is on screen. UIKit reports it only at rest, so while a scroll
 * view drags the keyboard down it comes from the finger, which UIKit keeps the edge under.
 */
function useKeyboardTop(active: boolean) {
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
    // Behind a sheet the keyboard belongs to someone else, but its leaving still counts.
    const follow = () => show(active ? rest.current : Math.max(shown.current, rest.current));
    follow();
    // Showing, hiding, undocking and a drag that is let go all come with this one.
    const listener = Keyboard.addListener("keyboardWillChangeFrame", (event) => {
      rest.current = dockedTop(event);
      cancelAnimationFrame(frame);
      // The next commit to mount takes the animation. Focus changes the field just before this, so
      // without the wait that commit could take it and the composer would jump.
      frame = requestAnimationFrame(() => {
        if (!follow() || !event.duration) return;
        const moving = event.duration * MOVING_SHARE;
        LayoutAnimation.configureNext({
          duration: moving,
          update: { duration: moving, type: "easeOut" },
        });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      listener.remove();
    };
  }, [active]);

  function drag(fingerY: number) {
    if (rest.current !== HIDDEN) show(Math.max(rest.current, fingerY));
  }

  return { top, drag };
}

/** Keeps its content, and a docked composer at the bottom of it, above the keyboard. */
export function KeyboardPage({
  headerOffset,
  active,
  children,
}: {
  headerOffset: number;
  /** The screen is the one in front, so the keyboard is up for a field on it. */
  active: boolean;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { top, drag } = useKeyboardTop(active);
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
          <DockRoomContext value={height > 0 ? height - covered - spacing.sm : Infinity}>
            {children}
          </DockRoomContext>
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
