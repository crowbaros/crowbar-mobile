import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import * as Haptics from "expo-haptics";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import type { PendingCopy } from "./clipboard";
import { clipboard, SFSymbol } from "./NativeControls";

const confirmationMs = 2000;

/** Text and icons in a code block's header grow together up to here, so the language and controls still fit. */
export const maxControlScale = 1.6;

/** Puts text on the clipboard and says so for a moment, to the hand, the eye and VoiceOver. */
export function useCopy() {
  const [copies, setCopies] = useState(0);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- run the timer that takes the confirmation away
  useEffect(() => {
    if (copies === 0) return;
    const timer = setTimeout(() => setCopies(0), confirmationMs);
    return () => clearTimeout(timer);
  }, [copies]);

  async function copy(text: string, spoken = "Copied", after?: PendingCopy) {
    const outcome = await clipboard.write(text, after);
    if (outcome === "failed") AccessibilityInfo.announceForAccessibility("Could not copy");
    if (outcome !== "copied") return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    AccessibilityInfo.announceForAccessibility(spoken);
    setCopies((count) => count + 1);
  }

  return { copied: copies > 0, copy };
}

/**
 * The quiet copy control. In a `header` it is a button like the others there. `beside` a message it is
 * one icon wide, with the confirmation below the icon. `below` an answer the icon lines up with the text,
 * and the target reaches to its right because the list clips anything further left.
 */
export function CopyControl({
  label,
  copied,
  loading = false,
  place = "header",
  onPress,
}: {
  readonly label: string;
  readonly copied: boolean;
  readonly loading?: boolean;
  readonly place?: "header" | "beside" | "below";
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const narrow = place === "beside";
  const below = place === "below";
  const confirmation = copied ? (
    <Text
      numberOfLines={1}
      // The word only just fits beside a message, so there it does not grow. The checkmark does.
      maxFontSizeMultiplier={narrow ? 1 : maxControlScale}
      style={[
        copyStyles.confirmation,
        narrow && copyStyles.narrowConfirmation,
        { color: theme.text.primary },
      ]}
    >
      Copied
    </Text>
  ) : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? "Copied" : label}
      accessibilityState={{ busy: loading, disabled: loading }}
      disabled={loading}
      onPress={onPress}
      style={({ pressed }) => [
        copyStyles.button,
        narrow && copyStyles.narrow,
        below && copyStyles.below,
        {
          backgroundColor: pressed && !below ? theme.bg.pressed : "transparent",
          opacity: pressed && below ? 0.5 : 1,
        },
      ]}
    >
      {place === "header" ? confirmation : null}
      {loading ? (
        <ActivityIndicator size="small" color={theme.text.muted} />
      ) : (
        <View>
          <SFSymbol
            name={copied ? "checkmark" : "doc.on.doc"}
            size={15 * Math.min(fontScale, maxControlScale)}
            weight={copied ? "semibold" : "regular"}
            tone={copied ? "primary" : "muted"}
          />
        </View>
      )}
      {place === "header" ? null : confirmation}
    </Pressable>
  );
}

/** Copies `text` exactly as given and says so in place. */
export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const { copied, copy } = useCopy();
  return <CopyControl label={label} copied={copied} onPress={() => void copy(text)} />;
}

const copyStyles = StyleSheet.create({
  button: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs + 2,
  },
  narrow: { width: 44, height: 44, paddingHorizontal: 0, flexDirection: "column", gap: 0 },
  below: { paddingHorizontal: 0, justifyContent: "flex-start" },
  confirmation: { ...typography.label, fontSize: 13, lineHeight: 18 },
  narrowConfirmation: { fontSize: 11, lineHeight: 14 },
});
