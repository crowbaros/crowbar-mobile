import { useRef, type ComponentRef } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { radius, spacing, typography, useTheme } from "../../design/tokens";
import { SFSymbol } from "./NativeControls";

export type TrayItem = {
  readonly id: string;
  readonly icon: string;
  /** A picture of it, instead of the icon. */
  readonly image?: string;
  readonly title: string;
  readonly detail?: string;
  readonly accessibilityLabel: string;
  readonly onPress?: () => void;
};

/** Up to here the chips grow with the text. Beyond it a phone would show less than one of them. */
const MAX_SCALE = 1.6;
const CHIP_HEIGHT = 48;
const CHIP_WIDTH = 204;
const GAP = spacing.xs + 2;

const scaleFor = (fontScale: number) => Math.min(Math.max(fontScale, 1), MAX_SCALE);
/** With the space below it. */
export const trayHeight = (fontScale: number) =>
  Math.round(CHIP_HEIGHT * scaleFor(fontScale)) + spacing.xs;

/** What goes out with the text: one line of chips in the capsule, in the order the message shows them. */
export function ComposerTray({
  items,
  locked,
  fontScale,
  room,
  inset,
  corner,
  onRemove,
}: {
  readonly items: readonly TrayItem[];
  /** They are on their way, so nothing can be taken out. */
  readonly locked: boolean;
  readonly fontScale: number;
  /** The width inside the capsule. No chip is wider, or its Remove button would be out of reach. */
  readonly room: number;
  /** The capsule's padding and corner. Chips scroll through to its edge, so one that is cut looks cut. */
  readonly inset: number;
  readonly corner: number;
  readonly onRemove: (id: string) => void;
}) {
  const theme = useTheme();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const shown = useRef<ReadonlySet<string> | null>(null);
  const scale = scaleFor(fontScale);
  // Without a Remove button the words would run to the edge.
  const body = [trayStyles.body, locked && trayStyles.locked];
  const width = Math.min(CHIP_WIDTH * scale, room || Infinity);

  /** A new chip can land in the middle, because quotes come first and images before documents. */
  function reveal() {
    const known = shown.current;
    const added = known ? items.findIndex(({ id }) => !known.has(id)) : -1;
    shown.current = new Set(items.map(({ id }) => id));
    if (added >= 0) scroll.current?.scrollTo({ x: added * (width + GAP), animated: true });
  }

  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      onContentSizeChange={reveal}
      style={[
        trayStyles.tray,
        {
          height: trayHeight(fontScale) + inset,
          margin: -inset,
          marginBottom: 0,
          borderTopLeftRadius: corner,
          borderTopRightRadius: corner,
        },
      ]}
      contentContainerStyle={{ gap: GAP, padding: inset, paddingBottom: spacing.xs }}
    >
      {items.map(({ id, icon, image, title, detail, accessibilityLabel, onPress }) => {
        const face = (
          <>
            <View
              style={[
                trayStyles.picture,
                {
                  width: 36 * scale,
                  height: 36 * scale,
                  backgroundColor: image ? undefined : theme.bg.pressed,
                },
              ]}
            >
              {image ? (
                <Image
                  accessibilityIgnoresInvertColors
                  source={{ uri: image }}
                  resizeMode="cover"
                  style={StyleSheet.absoluteFill}
                />
              ) : (
                <SFSymbol name={icon} size={16 * scale} weight="regular" tone="muted" />
              )}
            </View>
            <View style={trayStyles.words}>
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={MAX_SCALE}
                ellipsizeMode={detail === undefined || image ? "middle" : "tail"}
                style={[trayStyles.title, { color: theme.text.primary }]}
              >
                {title}
              </Text>
              {detail ? (
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={MAX_SCALE}
                  style={[trayStyles.detail, { color: theme.text.muted }]}
                >
                  {detail}
                </Text>
              ) : null}
            </View>
          </>
        );
        return (
          <View
            key={id}
            style={[
              trayStyles.chip,
              { width, backgroundColor: theme.bg.surface, borderColor: theme.border.subtle },
            ]}
          >
            {onPress ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                disabled={locked}
                onPress={onPress}
                style={({ pressed }) => [...body, { opacity: pressed ? 0.6 : 1 }]}
              >
                {face}
              </Pressable>
            ) : (
              <View accessible accessibilityLabel={accessibilityLabel} style={body}>
                {face}
              </View>
            )}
            {locked ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Remove ${title}`}
                onPress={() => onRemove(id)}
                style={({ pressed }) => [trayStyles.remove, { opacity: pressed ? 0.5 : 1 }]}
              >
                <SFSymbol name="xmark" size={11} weight="semibold" tone="muted" />
              </Pressable>
            )}
          </View>
        );
      })}
    </ScrollView>
  );
}

const trayStyles = StyleSheet.create({
  tray: { borderCurve: "continuous", overflow: "hidden", flexGrow: 0 },
  chip: {
    height: "100%",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: radius.xl,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
  body: {
    flex: 1,
    height: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.xs + 2,
  },
  locked: { paddingRight: spacing.md },
  picture: {
    borderRadius: radius.lg,
    borderCurve: "continuous",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  words: { flex: 1 },
  title: { ...typography.label, fontSize: 13, lineHeight: 17 },
  detail: { ...typography.body, fontSize: 12, lineHeight: 15 },
  remove: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});
