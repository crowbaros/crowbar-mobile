import { createContext, useContext, useState, type ReactNode } from "react";
import { TextInput, useWindowDimensions, View } from "react-native";
import { arrangeDock, DOCK_GAP, hasStatusRoom, type DockFocus } from "./dockArrangement";
import { useDockRoom } from "./ComposerDock";

/** What the dock grants a card, and how the card's fields say that they went. */
const PromptPlaceContext = createContext({
  height: Infinity,
  pinned: true,
  shown: true,
  fieldGone: () => {},
});

/**
 * How the composer's text, which is not a React Native field, says that it has the keyboard, and
 * what its menu has to leave clear.
 */
export const ComposerFocusContext = createContext<{
  took: (blur: () => void) => void;
  left: () => void;
  /** From the composer to the top of a request's chip, or null while the request itself is open. */
  above: number | null;
}>({
  took: () => {},
  left: () => {},
  above: 0,
});

type Holder = { readonly focus: DockFocus; readonly blur?: () => void };
const NOBODY: Holder = { focus: null };

/**
 * Puts what the Agent waits for above the rest of the dock, as a card or as a chip.
 * `arrangeDock` has the rule.
 */
export function PromptDock({
  card,
  chip,
  collapsed = false,
  onUse,
  status,
  children,
}: {
  readonly card?: ReactNode;
  readonly chip?: (place: {
    readonly compact: boolean;
    /** Makes room for the card. */
    readonly open: () => void;
  }) => ReactNode;
  /** The person put the card away. */
  readonly collapsed?: boolean;
  /** Any touch or field in the card or the chip. */
  readonly onUse?: () => void;
  /** Goes above `children`, and only where they leave room for it. */
  readonly status?: ReactNode;
  /** The composer. */
  readonly children?: ReactNode;
}) {
  const room = useDockRoom();
  const { fontScale } = useWindowDimensions();
  const [{ focus, blur }, setHolder] = useState<Holder>(NOBODY);
  const [height, setHeight] = useState(0);
  const [composer, setComposer] = useState(0);
  const [asked, setAsked] = useState(0);
  if (focus === "composer" && !children) setHolder(NOBODY);

  const place = { room, composer: children ? height : 0, fontScale, focus };
  const now = arrangeDock({ ...place, collapsed });
  const waiting = Boolean(card);
  const chipped = waiting && !now.card;
  const beside = chipped && now.chip === "beside";
  const aside = waiting && !now.composer;
  const above = !waiting || beside ? 0 : now.card ? null : height - composer + DOCK_GAP + asked;

  // Both wait a frame, for the next field to take over and for the room to follow the keyboard.
  function fieldGone() {
    requestAnimationFrame(() => {
      if (!TextInput.State.currentlyFocusedInput())
        setHolder((before) => (before.focus === "prompt" ? NOBODY : before));
    });
  }
  function composerLeft() {
    requestAnimationFrame(() =>
      setHolder((before) => (before.focus === "composer" ? NOBODY : before)),
    );
  }

  return (
    <View
      pointerEvents="box-none"
      style={{
        gap: DOCK_GAP,
        flexDirection: beside ? "row" : "column",
        alignItems: beside ? "flex-end" : "stretch",
      }}
    >
      {waiting ? (
        <View
          pointerEvents="box-none"
          onLayout={({ nativeEvent }) => setAsked(nativeEvent.layout.height)}
          onTouchStart={onUse}
          onFocus={() => {
            // Buttons take focus as well, from a hardware keyboard.
            if (!TextInput.State.currentlyFocusedInput()) return;
            setHolder({ focus: "prompt" });
            onUse?.();
          }}
          onBlur={fieldGone}
        >
          {chipped
            ? chip?.({
                compact: beside,
                open() {
                  if (!arrangeDock({ ...place, collapsed: false }).card) blur?.();
                },
              })
            : null}
          <View
            pointerEvents="box-none"
            style={{ maxHeight: now.height, display: now.card ? "flex" : "none" }}
          >
            <PromptPlaceContext
              value={{ height: now.height, pinned: now.pinned, shown: now.card, fieldGone }}
            >
              {card}
            </PromptPlaceContext>
          </View>
        </View>
      ) : null}
      {children ? (
        <View
          // Flattening this view as it comes back would move the text to another parent, and that
          // costs it the keyboard.
          collapsable={false}
          pointerEvents={aside ? "none" : "box-none"}
          accessibilityElementsHidden={aside}
          onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
          // Still mounted when it steps aside: a rotation takes the keyboard away and gives it back.
          style={[
            { gap: DOCK_GAP, flex: beside ? 1 : undefined },
            aside && { position: "absolute", left: 0, right: 0, bottom: 0, opacity: 0 },
          ]}
        >
          <ComposerFocusContext
            value={{
              took: (putAway) => setHolder({ focus: "composer", blur: putAway }),
              left: composerLeft,
              above,
            }}
          >
            {hasStatusRoom(room, composer) ? status : null}
            <View
              collapsable={false}
              pointerEvents="box-none"
              onLayout={({ nativeEvent }) => setComposer(nativeEvent.layout.height)}
            >
              {children}
            </View>
          </ComposerFocusContext>
        </View>
      ) : null}
    </View>
  );
}

export function usePromptPlace() {
  return useContext(PromptPlaceContext);
}
