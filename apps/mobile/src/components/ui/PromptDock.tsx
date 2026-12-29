import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Keyboard, TextInput, useWindowDimensions, View } from "react-native";
import { spacing } from "../../design/tokens";
import { useDockRoom } from "./ComposerDock";

const PromptRoomContext = createContext(Infinity);

/** The height that the rest of the dock leaves for a prompt. */
export function usePromptRoom() {
  return useContext(PromptRoomContext);
}

/** Up to this height the dock may take all the room there is, as it must above a keyboard. */
const ALWAYS = 420;
const SHARE = 0.7;
/** With less room than this, a prompt that is being written in and the composer don't both fit. */
const TIGHT = 560;

/**
 * Puts `prompt` above the rest of the dock and makes it alone give way when both don't fit. Part of
 * the transcript stays in view wherever there is room for it.
 */
export function PromptDock({
  prompt,
  children,
}: {
  readonly prompt: ReactNode;
  readonly children?: ReactNode;
}) {
  const room = useDockRoom();
  const { fontScale } = useWindowDimensions();
  const [writing, setWriting] = useState(false);
  const [rest, setRest] = useState(0);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- a field that goes with its prompt never reports that it lost the keyboard
  useEffect(() => {
    const listener = Keyboard.addListener("keyboardDidHide", () => setWriting(false));
    return () => listener.remove();
  }, []);

  const cap = fontScale >= 1.4 ? room : Math.max(room * SHARE, Math.min(room, ALWAYS));
  const aside = Boolean(prompt) && writing && room < TIGHT;
  return (
    <View
      pointerEvents="box-none"
      style={{ gap: spacing.sm, maxHeight: prompt && Number.isFinite(cap) ? cap : undefined }}
    >
      {prompt ? (
        <View
          pointerEvents="box-none"
          style={{ flexShrink: 1 }}
          onFocus={() => setWriting(true)}
          onBlur={() => {
            // The next field of the same card may be about to take over.
            requestAnimationFrame(() => {
              if (!TextInput.State.currentlyFocusedInput()) setWriting(false);
            });
          }}
        >
          <PromptRoomContext value={cap - (children && !aside ? rest + spacing.sm : 0)}>
            {prompt}
          </PromptRoomContext>
        </View>
      ) : null}
      {children ? (
        <View
          pointerEvents="box-none"
          onLayout={({ nativeEvent }) => setRest(nativeEvent.layout.height)}
          style={{ gap: spacing.sm, display: aside ? "none" : "flex" }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}
