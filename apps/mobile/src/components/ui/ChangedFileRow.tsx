import { useState } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol, type SymbolTone } from "./NativeControls";

export type LineCounts = { readonly added: number; readonly deleted: number };

const MINUS = "\u2212";

export function spokenCounts({ added, deleted }: LineCounts) {
  return `${added} added, ${deleted} deleted`;
}

/** Lines added and deleted, or a word that stands in for numbers nobody knows. */
export function DiffCounts({ counts }: { readonly counts: LineCounts | string }) {
  const theme = useTheme();
  if (typeof counts === "string")
    return <Text style={[rowStyles.counts, { color: theme.text.muted }]}>{counts}</Text>;
  const { added, deleted } = counts;
  return (
    <Text accessibilityLabel={spokenCounts(counts)} style={rowStyles.counts}>
      {added > 0 ? <Text style={{ color: theme.diff.added }}>{`+${added}`}</Text> : null}
      {added > 0 && deleted > 0 ? " " : null}
      {deleted > 0 ? (
        <Text style={{ color: theme.diff.deleted }}>{`${MINUS}${deleted}`}</Text>
      ) : null}
    </Text>
  );
}

export function splitPath(path: string) {
  const at = path.lastIndexOf("/") + 1;
  return { name: path.slice(at), folder: path.slice(0, Math.max(0, at - 1)) };
}

/** One changed file, which opens its diff. */
export function ChangedFileRow({
  path,
  icon,
  tone,
  kind,
  counts,
  onPress,
}: {
  readonly path: string;
  readonly icon: string;
  readonly tone: SymbolTone;
  readonly kind: string;
  readonly counts?: LineCounts | string;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  const { name, folder } = splitPath(path);
  const spoken = typeof counts === "object" ? spokenCounts(counts) : counts;
  const stacked = fontScale >= 1.6;
  const shown = counts === undefined ? null : <DiffCounts counts={counts} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, kind, spoken, folder].filter(Boolean).join(", ")}
      accessibilityHint="Opens its diff in the inspector"
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPress={onPress}
      style={({ pressed }) => [
        rowStyles.row,
        {
          backgroundColor: pressed ? theme.bg.pressed : "transparent",
          outlineColor: theme.focus,
          outlineWidth: focused ? 2 : 0,
        },
      ]}
    >
      <SFSymbol name={icon} size={12} weight="semibold" tone={tone} />
      <View style={rowStyles.text}>
        <Text numberOfLines={2} style={[rowStyles.name, { color: theme.text.primary }]}>
          {name}
        </Text>
        {folder ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="head"
            style={[rowStyles.folder, { color: theme.text.muted }]}
          >
            {folder}
          </Text>
        ) : null}
        {stacked ? shown : null}
      </View>
      {stacked ? null : shown}
    </Pressable>
  );
}

const rowStyles = StyleSheet.create({
  row: {
    minHeight: 48,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.sm,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  text: { flex: 1 },
  name: { ...typography.label, fontSize: 14, lineHeight: 19 },
  folder: { ...typography.body, fontSize: 12, lineHeight: 16 },
  counts: {
    ...typography.label,
    fontWeight: "500",
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ["tabular-nums"],
  },
});
