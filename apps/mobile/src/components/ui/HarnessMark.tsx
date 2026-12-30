import {
  Image,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ImageSourcePropType,
} from "react-native";
import { radius, typography, useTheme } from "../../design/tokens";
import { monogram } from "./monogram";

const marks = new Map<string, { source: ImageSourcePropType; ownColors?: true }>([
  ["codex", { source: require("../../../assets/harness/codex.png") }],
  ["claude-code", { source: require("../../../assets/harness/claude-code.png") }],
  ["opencode", { source: require("../../../assets/harness/opencode.png") }],
  ["antigravity", { source: require("../../../assets/harness/antigravity.png"), ownColors: true }],
]);

/** Which harness something is about. A kind without a mark of its own gets letters from its name. */
export function HarnessMark({
  kind,
  name,
  size,
  tone,
}: {
  readonly kind?: string;
  readonly name: string;
  readonly size: number;
  /** `muted` stands within text, so its letters get a box that holds them together. */
  readonly tone: "muted" | "primary" | "onAccent";
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const side = size * Math.min(Math.max(fontScale, 1), 2);
  const color = theme.text[tone];
  const box = theme.mode === "Dark" ? theme.bg.elevated : theme.bg.surface;
  const mark = marks.get(kind ?? "");
  if (mark)
    return (
      <Image
        accessible={false}
        source={mark.source}
        tintColor={mark.ownColors ? undefined : color}
        style={{ width: side, height: side }}
      />
    );
  return (
    <View
      accessibilityElementsHidden
      style={[
        markStyles.letters,
        { minWidth: side, height: side },
        tone === "muted" && [markStyles.boxed, { backgroundColor: box }],
      ]}
    >
      <Text
        allowFontScaling={false}
        style={[markStyles.text, { color, fontSize: side * 0.64, lineHeight: side * 0.85 }]}
      >
        {monogram(name)}
      </Text>
    </View>
  );
}

const markStyles = StyleSheet.create({
  letters: { alignItems: "center", justifyContent: "center" },
  boxed: { paddingHorizontal: 3, borderRadius: radius.sm / 2, borderCurve: "continuous" },
  text: { ...typography.bold },
});
