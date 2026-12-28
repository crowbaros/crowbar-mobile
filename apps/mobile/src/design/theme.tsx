import { createContext, useContext, useState, type ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export const palettes = {
  Dark: {
    canvas: "#080D12",
    surface: "#17212B",
    text: "#D8E5EC",
    muted: "#A8BAC7",
    line: "#667781",
    accent: "#49D7E8",
    onAccent: "#080D12",
    focus: "#79EAFA",
    agent: "#E781D2",
  },
  Light: {
    canvas: "#F4F7F9",
    surface: "#EAF0F3",
    text: "#080D12",
    muted: "#3E515D",
    line: "#748695",
    accent: "#086A78",
    onAccent: "#FFFFFF",
    focus: "#003C48",
    agent: "#981E87",
  },
  Paper: {
    canvas: "#F7F2E8",
    surface: "#EAE3D7",
    text: "#211F1C",
    muted: "#585246",
    line: "#8C8071",
    accent: "#476765",
    onAccent: "#FCF9F2",
    focus: "#243934",
    agent: "#981E87",
  },
};
export type Appearance = keyof typeof palettes;
export const Colors = createContext(palettes.Dark);
export const fonts = {
  body: "Manrope_400Regular",
  label: "Manrope_600SemiBold",
  bold: "Manrope_700Bold",
  mono: "IBMPlexMono_400Regular",
};
export const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  group: { gap: 8 },
  page: {
    padding: 16,
    gap: 24,
    maxWidth: 720,
    width: "100%",
    alignSelf: "center",
  },
  body: { fontFamily: fonts.body, fontSize: 16, lineHeight: 24 },
  title: { fontFamily: fonts.bold, fontSize: 24, lineHeight: 30 },
  label: { fontFamily: fonts.label, fontSize: 16, lineHeight: 22 },
  note: { fontFamily: fonts.body, fontSize: 14, lineHeight: 20 },
  code: { fontFamily: fonts.mono, fontSize: 14, lineHeight: 21 },
  action: {
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    justifyContent: "center",
    flexShrink: 1,
  },
  field: {
    minHeight: 44,
    maxHeight: 144,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
});

export function Copy({
  kind = "body",
  style,
  ...props
}: TextProps & { kind?: "body" | "label" | "title" | "note" | "code" }) {
  const c = useContext(Colors);
  return (
    <Text
      {...props}
      style={[
        styles[kind],
        { color: kind === "note" ? c.muted : c.text },
        style,
      ]}
    />
  );
}

type ActionProps = {
  title: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
  selected?: boolean;
  expanded?: boolean;
  children?: ReactNode;
};

export function Action({
  title,
  onPress,
  primary,
  disabled,
  selected,
  expanded,
  children,
}: ActionProps) {
  const c = useContext(Colors);
  const [focus, setFocus] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected, expanded }}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        {
          backgroundColor:
            primary && !disabled
              ? c.accent
              : pressed || selected || disabled
                ? c.surface
                : "transparent",
          outlineColor: c.focus,
          outlineWidth: focus ? 2 : 0,
          outlineOffset: 2,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <Copy
        kind="label"
        style={{
          color: disabled ? c.muted : primary ? c.onAccent : c.accent,
          textAlign: primary ? "center" : "left",
        }}
      >
        {selected ? "✓ " : ""}
        {title}
        {expanded === undefined ? "" : expanded ? "  −" : "  +"}
      </Copy>
      {children}
    </Pressable>
  );
}

export function Field({
  label,
  style,
  ...props
}: TextInputProps & { label: string }) {
  const c = useContext(Colors);
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      <Copy kind="label">{label}</Copy>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.muted}
        selectionColor={c.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...props}
        style={[
          styles.body,
          styles.field,
          {
            color: c.text,
            backgroundColor: c.surface,
            borderColor: focused ? c.focus : c.line,
            outlineWidth: focused ? 2 : 0,
            outlineColor: c.focus,
          },
          style,
        ]}
      />
    </View>
  );
}

export function Page({ children }: { children: ReactNode }) {
  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={{ flex: 1 }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={styles.page}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Notice({ text }: { text: string }) {
  return text ? (
    <Copy accessibilityRole="alert" accessibilityLiveRegion="polite">
      {text}
    </Copy>
  ) : null;
}
