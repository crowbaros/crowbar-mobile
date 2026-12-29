import { useRef, useState } from "react";
import { AccessibilityInfo, Pressable, StyleSheet, Text } from "react-native";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";

const confirmationMs = 2000;

/** Copies `text` exactly as given and says so in place. */
export function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

  async function copy() {
    if (!(await Clipboard.setStringAsync(text))) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    AccessibilityInfo.announceForAccessibility("Copied");
    setCopied(true);
    clearTimeout(reset.current);
    reset.current = setTimeout(() => setCopied(false), confirmationMs);
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? "Copied" : label}
      onPress={() => void copy()}
      style={({ pressed }) => [
        copyStyles.button,
        { backgroundColor: pressed ? theme.bg.pressed : "transparent" },
      ]}
    >
      {copied ? (
        <Text
          maxFontSizeMultiplier={1.6}
          style={[copyStyles.confirmation, { color: theme.text.primary }]}
        >
          Copied
        </Text>
      ) : null}
      <SFSymbol
        name={copied ? "checkmark" : "doc.on.doc"}
        size={15}
        weight={copied ? "semibold" : "regular"}
        tone={copied ? "primary" : "muted"}
      />
    </Pressable>
  );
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
  confirmation: { ...typography.label, fontSize: 13, lineHeight: 18 },
});
