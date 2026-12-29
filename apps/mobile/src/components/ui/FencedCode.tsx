import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { CopyButton, maxControlScale } from "./CopyButton";
import { createHighlighter, languageLabel, type CodeChunk } from "./highlight";
import { SFSymbol } from "./NativeControls";
import { Copy } from "./primitives";
import { SelectableText } from "./SelectableText";

function Chunk({ spans }: { readonly spans: CodeChunk }) {
  const { syntax } = useTheme();
  return (
    <Text>
      {spans.map((span, index) =>
        span.kind ? (
          <Text key={index} style={{ color: syntax[span.kind] }}>
            {span.text}
          </Text>
        ) : (
          span.text
        ),
      )}
    </Text>
  );
}

/** A fenced code block. The header stays put while long lines scroll sideways beneath it. */
export function FencedCode({
  code,
  language,
  growing = false,
  wrapped,
  onWrappedChange,
}: {
  readonly code: string;
  readonly language: string;
  readonly growing?: boolean;
  readonly wrapped: boolean;
  readonly onWrappedChange: (wrapped: boolean) => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [highlight] = useState(() => createHighlighter(language));
  const label = languageLabel(language);
  // The closing fence arrives a character at a time and is not part of the code.
  const source = growing ? code.replace(/\n[ \t]*(?:`+|~+)$/, "") : code;
  const colored = highlight(source, growing).map((spans, index) => (
    <Chunk key={index} spans={spans} />
  ));
  const text = growing ? (
    <Copy kind="code" style={codeStyles.code}>
      {colored}
    </Copy>
  ) : (
    <SelectableText code text={source} style={codeStyles.code}>
      {colored}
    </SelectableText>
  );

  return (
    <View
      style={[
        codeStyles.frame,
        { backgroundColor: theme.bg.surface, borderColor: theme.border.subtle },
      ]}
    >
      <View style={[codeStyles.header, { borderBottomColor: theme.border.subtle }]}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={maxControlScale}
          style={[codeStyles.label, { color: theme.text.muted }]}
        >
          {label}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Wrap ${label} code`}
          accessibilityState={{ selected: wrapped }}
          onPress={() => onWrappedChange(!wrapped)}
          style={({ pressed }) => [
            codeStyles.toggle,
            { backgroundColor: pressed ? theme.bg.pressed : "transparent" },
          ]}
        >
          <SFSymbol
            name="arrow.turn.down.left"
            size={15 * Math.min(fontScale, maxControlScale)}
            weight={wrapped ? "semibold" : "regular"}
            tone={wrapped ? "accent" : "muted"}
          />
        </Pressable>
        <CopyButton text={source} label={`Copy ${label} code`} />
      </View>
      {wrapped ? (
        text
      ) : (
        <ScrollView horizontal keyboardShouldPersistTaps="handled">
          {text}
        </ScrollView>
      )}
    </View>
  );
}

const codeStyles = StyleSheet.create({
  frame: {
    borderRadius: radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  header: {
    minHeight: 44,
    paddingLeft: spacing.md,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  label: { ...typography.label, fontSize: 13, lineHeight: 18, flex: 1 },
  toggle: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  code: { padding: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.md },
});
