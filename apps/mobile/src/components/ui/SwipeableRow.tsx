import { useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { fonts, spacing, useTheme } from "../../design/tokens";
import { SFSymbol, type SymbolTone } from "./NativeControls";

export type SwipeAction = {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly tone: "accent" | "neutral" | "danger";
  readonly onPress: () => void;
};

const BASE_ACTION_WIDTH = 84;

export function SwipeableRow({
  actions,
  disabled = false,
  children,
}: {
  readonly actions: readonly SwipeAction[];
  readonly disabled?: boolean;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const [rowWidth, setRowWidth] = useState(0);
  const [revealed, setRevealed] = useState(false);

  if (disabled || actions.length === 0) {
    return <View>{children}</View>;
  }

  const actionWidth = Math.min(
    116,
    Math.round(BASE_ACTION_WIDTH * Math.max(1, Math.min(fontScale, 1.35))),
  );
  const actionsWidth = actions.length * actionWidth;

  function trigger(action: SwipeAction) {
    setRevealed(false);
    scrollRef.current?.scrollTo({ x: 0, animated: true });
    action.onPress();
  }

  function updateRevealed(offsetX: number) {
    const next = offsetX > 8;
    if (next !== revealed) setRevealed(next);
  }

  return (
    <View
      onLayout={(event) => {
        const nextWidth = Math.round(event.nativeEvent.layout.width);
        if (nextWidth > 0 && nextWidth !== rowWidth) {
          if (rowWidth > 0) {
            setRevealed(false);
            scrollRef.current?.scrollTo({ x: 0, animated: false });
          }
          setRowWidth(nextWidth);
        }
      }}
      accessibilityActions={actions.map((action) => ({
        name: action.id,
        label: action.label,
      }))}
      onAccessibilityAction={(event) => {
        const matched = actions.find((action) => action.id === event.nativeEvent.actionName);
        if (matched) trigger(matched);
      }}
    >
      <ScrollView
        ref={scrollRef}
        horizontal
        bounces={false}
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToOffsets={[0, actionsWidth]}
        keyboardShouldPersistTaps="handled"
        scrollEnabled={rowWidth > 0}
        onScroll={(event) => updateRevealed(event.nativeEvent.contentOffset.x)}
        onScrollEndDrag={(event) => updateRevealed(event.nativeEvent.contentOffset.x)}
        onMomentumScrollEnd={(event) => updateRevealed(event.nativeEvent.contentOffset.x)}
        scrollEventThrottle={64}
        contentContainerStyle={rowWidth > 0 ? undefined : swipeStyles.pendingContent}
      >
        <View style={rowWidth > 0 ? { width: rowWidth, flexShrink: 0 } : swipeStyles.pendingWidth}>
          {children}
        </View>
        {rowWidth > 0 ? (
          <View
            accessibilityElementsHidden={!revealed}
            importantForAccessibility={revealed ? "yes" : "no-hide-descendants"}
            style={[swipeStyles.actionsRow, { width: actionsWidth }]}
          >
            {actions.map((action) => {
              const neutralBg = theme.mode === "Light" ? theme.bg.surface : theme.bg.elevated;
              const bg =
                action.tone === "danger"
                  ? theme.status.danger
                  : action.tone === "accent"
                    ? theme.accent
                    : neutralBg;
              const pressedBg =
                action.tone === "danger"
                  ? theme.status.danger
                  : action.tone === "accent"
                    ? theme.accentPressed
                    : theme.bg.pressed;
              const fg =
                action.tone === "danger"
                  ? theme.text.onDanger
                  : action.tone === "accent"
                    ? theme.text.onAccent
                    : theme.text.primary;
              const iconTone: SymbolTone =
                action.tone === "danger"
                  ? "onDanger"
                  : action.tone === "accent"
                    ? "onAccent"
                    : "primary";
              return (
                <Pressable
                  key={action.id}
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  onPress={() => trigger(action)}
                  style={({ pressed }) => [
                    swipeStyles.actionButton,
                    {
                      width: actionWidth,
                      backgroundColor: pressed ? pressedBg : bg,
                      opacity: pressed && action.tone === "danger" ? 0.9 : 1,
                    },
                  ]}
                >
                  <SFSymbol name={action.icon} size={16} weight="semibold" tone={iconTone} />
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.35}
                    style={[swipeStyles.actionLabel, { color: fg }]}
                  >
                    {action.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const swipeStyles = StyleSheet.create({
  pendingContent: {
    width: "100%",
  },
  pendingWidth: {
    flex: 1,
    width: "100%",
  },
  actionsRow: {
    flexDirection: "row",
  },
  actionButton: {
    minHeight: 44,
    paddingHorizontal: spacing.xs,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  actionLabel: {
    fontFamily: fonts.label,
    fontSize: 12,
    lineHeight: 16,
    textAlign: "center",
  },
});
