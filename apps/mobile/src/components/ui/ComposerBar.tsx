import { useState, type ReactNode } from "react";
import {
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ViewProps,
} from "react-native";
import { requireNativeView } from "expo";
import { spacing, typography, useTheme } from "../../design/tokens";
import { ComposerAction, type ComposerActionState } from "./ComposerAction";
import { ComposerChip, type ComposerChipState } from "./ComposerChip";
import { ACTION_SIZE, composerForm, type ComposerForm } from "./composerForm";
import { ComposerInput } from "./ComposerInput";
import { GlassSurface } from "./Glass";
import { hasNativeUI } from "./NativeControls";
import { Notice } from "./primitives";

/** Longer drafts never fit beside the chip, so there is no need to lay all of one out. */
const MEASURED_LENGTH = 200;
/** The line height of `ComposerInput`, and the space it leaves above and below its text. */
const TEXT_LINE = 22;
const TEXT_PADDING = 22;
/** Where the chip is among the capsule's children. */
const CHIP_PART = 1;
const CAPSULE_PADDING = spacing.xs;
const CAPSULE_RADIUS = ACTION_SIZE / 2 + CAPSULE_PADDING;

type NativeCapsuleProps = ViewProps & {
  arrangement: string;
  crossedPart: number;
  outlineColor: string;
  outlineRadius: number;
};

const NativeCapsule = hasNativeUI
  ? requireNativeView<NativeCapsuleProps>("CrowbarNativeUI", "ComposerCapsule")
  : null;

/** Glides its direct children to their new places when it grows or shrinks or `arrangement` changes. */
function Capsule({
  arrangement,
  focused,
  onWidth,
  children,
}: {
  /** Empty until everything it depends on is measured, because what moves before that must not show. */
  readonly arrangement: string;
  readonly focused: boolean;
  readonly onWidth: (width: number) => void;
  readonly children: ReactNode;
}) {
  const theme = useTheme();
  const layout = {
    style: composerStyles.capsule,
    onLayout: ({ nativeEvent }: LayoutChangeEvent) => onWidth(nativeEvent.layout.width),
  };
  if (!NativeCapsule) return <View {...layout}>{children}</View>;
  return (
    <NativeCapsule
      arrangement={arrangement}
      crossedPart={CHIP_PART}
      outlineColor={focused ? theme.focus : theme.border.subtle}
      outlineRadius={CAPSULE_RADIUS}
      {...layout}
    >
      {children}
    </NativeCapsule>
  );
}

export function ComposerBar({
  value,
  onChangeText,
  onFocus,
  placeholder,
  inputLabel,
  statusHint,
  editable = true,
  chip,
  action,
  onAction,
  error,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onFocus?: () => void;
  readonly placeholder: string;
  readonly inputLabel: string;
  readonly statusHint?: string;
  readonly editable?: boolean;
  readonly chip: ComposerChipState;
  readonly action: ComposerActionState;
  /** Gets the `id` of the action or menu item that was chosen. */
  readonly onAction: (id: string) => void;
  readonly error?: string;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  const [row, setRow] = useState(0);
  const [chipSize, setChipSize] = useState({ width: 0, height: ACTION_SIZE });
  const [placeholderWidth, setPlaceholderWidth] = useState(0);
  const [draft, setDraft] = useState<{ width: number; breaks: boolean } | null>(null);
  const [form, setForm] = useState<ComposerForm>(
    value.length > 24 || value.includes("\n") ? "stacked" : "row",
  );

  // The next draft must not be judged by the width of the one that was sent.
  if (!value && draft) setDraft(null);
  // Without a draft the placeholder's width is already known, so a send that clears many lines
  // changes the height and the form in one commit.
  const text = value ? draft : { width: placeholderWidth, breaks: false };
  const measured = row > 0 && chipSize.width > 0 && placeholderWidth > 0 && text !== null;
  const wanted = measured
    ? composerForm(form, {
        row,
        chip: chipSize.width,
        text: text.width,
        padding: 2 * spacing.sm,
        breaks: text.breaks,
        fontScale,
      })
    : form;
  if (wanted !== form) setForm(wanted);
  const [settled, setSettled] = useState(measured);
  if (measured && !settled) setSettled(true);

  const line = Math.ceil(TEXT_LINE * fontScale) + TEXT_PADDING;
  const toolbar = Math.max(ACTION_SIZE, chipSize.height, line);
  return (
    <View style={composerStyles.wrapper}>
      {error ? <Notice text={error} tone="error" /> : null}
      {statusHint ? (
        <Text style={[composerStyles.statusHint, { color: theme.text.muted }]}>{statusHint}</Text>
      ) : null}
      <View accessibilityElementsHidden pointerEvents="none" style={composerStyles.ruler}>
        <Text
          style={composerStyles.measure}
          onLayout={({ nativeEvent }) => setPlaceholderWidth(nativeEvent.layout.width)}
        >
          {placeholder}
        </Text>
        {value ? (
          <Text
            style={composerStyles.measure}
            onLayout={({ nativeEvent: { layout } }) =>
              setDraft({
                width: layout.width,
                breaks: layout.height > 1.5 * TEXT_LINE * fontScale,
              })
            }
          >
            {/* A line break at the end has no height of its own without something after it. */}
            {value.slice(0, MEASURED_LENGTH) + "\u200b"}
          </Text>
        ) : null}
      </View>
      <Capsule
        arrangement={settled ? `${wanted}:${chipSize.width}` : ""}
        focused={focused}
        onWidth={(width) => setRow(width - 2 * CAPSULE_PADDING)}
      >
        <GlassSurface style={composerStyles.surface} />
        {/* The chip and the button keep their place at the bottom in both forms. */}
        <View
          pointerEvents="box-none"
          collapsable={false}
          style={[composerStyles.leading, { height: toolbar }]}
        >
          <View
            style={composerStyles.chip}
            onLayout={({ nativeEvent: { layout } }) =>
              setChipSize({ width: layout.width, height: layout.height })
            }
          >
            <ComposerChip {...chip} />
          </View>
        </View>
        {/* The text stays the same view, so focus, selection and dictation go on. In the row it
              always has one line, whatever height the input still reports for the last text. Never
              collapsable, because React Native drops a view that draws nothing, and the input would
              lose focus as it moved to another parent. */}
        <View
          collapsable={false}
          style={
            form === "row"
              ? {
                  height: line,
                  overflow: "hidden",
                  marginVertical: (toolbar - line) / 2,
                  marginLeft: chipSize.width,
                  marginRight: ACTION_SIZE,
                }
              : { marginBottom: toolbar }
          }
        >
          <ComposerInput
            label={inputLabel}
            placeholder={placeholder}
            editable={editable}
            value={value}
            onChangeText={onChangeText}
            onFocus={() => {
              setFocused(true);
              onFocus?.();
            }}
            onBlur={() => setFocused(false)}
          />
        </View>
        <View collapsable={false} style={[composerStyles.trailing, { height: toolbar }]}>
          <ComposerAction state={action} onAction={onAction} />
        </View>
      </Capsule>
    </View>
  );
}

const composerStyles = StyleSheet.create({
  wrapper: {
    gap: spacing.xs + 2,
  },
  statusHint: {
    ...typography.body,
    fontSize: 12,
    lineHeight: 16,
    paddingHorizontal: spacing.sm,
  },
  ruler: {
    position: "absolute",
    width: 10_000,
    height: 0,
    overflow: "hidden",
    opacity: 0,
    alignItems: "flex-start",
  },
  /** The same type as `ComposerInput`. */
  measure: {
    ...typography.body,
    fontSize: 16,
    lineHeight: TEXT_LINE,
  },
  capsule: { padding: CAPSULE_PADDING },
  surface: {
    ...StyleSheet.absoluteFill,
    borderRadius: CAPSULE_RADIUS,
    borderCurve: "continuous",
  },
  leading: {
    position: "absolute",
    left: CAPSULE_PADDING,
    right: CAPSULE_PADDING + ACTION_SIZE,
    bottom: CAPSULE_PADDING,
    flexDirection: "row",
    alignItems: "center",
  },
  chip: { maxWidth: "100%" },
  trailing: {
    position: "absolute",
    right: CAPSULE_PADDING,
    bottom: CAPSULE_PADDING,
    justifyContent: "center",
  },
});
