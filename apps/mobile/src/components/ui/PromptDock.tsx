import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";
import { spacing } from "../../design/tokens";
import { useDockRoom } from "./ComposerDock";

/** Up to this height the dock may take all the room there is, as it must above a keyboard. */
const ALWAYS = 420;
const SHARE = 0.7;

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
  const cap = fontScale >= 1.4 ? room : Math.max(room * SHARE, Math.min(room, ALWAYS));
  return (
    <View
      pointerEvents="box-none"
      style={{ gap: spacing.sm, maxHeight: prompt && Number.isFinite(cap) ? cap : undefined }}
    >
      {prompt ? (
        <View pointerEvents="box-none" style={{ flexShrink: 1 }}>
          {prompt}
        </View>
      ) : null}
      {children ? (
        <View pointerEvents="box-none" style={{ gap: spacing.sm }}>
          {children}
        </View>
      ) : null}
    </View>
  );
}
