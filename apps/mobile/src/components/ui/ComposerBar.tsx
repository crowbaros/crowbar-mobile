import { useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { spacing, typography, useTheme } from "../../design/tokens";
import { ComposerAction, type ComposerActionState } from "./ComposerAction";
import { ComposerChip, type ComposerChipState } from "./ComposerChip";
import { ACTION_SIZE, composerForm, type ComposerForm } from "./composerForm";
import { ComposerInput } from "./ComposerInput";
import { GlassSurface } from "./Glass";
import { glideLayout } from "./motion";
import { Notice } from "./primitives";

/** Longer drafts never fit beside the chip, so there is no need to lay all of one out. */
const MEASURED_LENGTH = 200;
const TEXT_LINE = 22;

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

  const shown = useRef({ measured, form, chip: chipSize.width });
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tell the native layout engine to animate the frames this commit moves
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = { measured, form, chip: chipSize.width };
    if (before.measured && (before.form !== form || before.chip !== chipSize.width)) glideLayout();
  }, [measured, form, chipSize.width]);

  const toolbar = Math.max(ACTION_SIZE, chipSize.height);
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
      <GlassSurface style={composerStyles.surface}>
        {/* Its own view, because restyling the surface as focus changes would cut short the
            animation that moves it with the keyboard. */}
        <View
          pointerEvents="none"
          style={[
            composerStyles.outline,
            { borderColor: focused ? theme.focus : theme.border.subtle },
          ]}
        />
        <View onLayout={({ nativeEvent }) => setRow(nativeEvent.layout.width)}>
          {/* The chip and the button keep their place at the bottom in both forms. Only the text
              moves, and it stays the same view, so focus, selection and dictation go on. */}
          <View
            style={
              form === "row"
                ? {
                    minHeight: toolbar,
                    justifyContent: "center",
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
          <View pointerEvents="box-none" style={composerStyles.leading}>
            <View
              style={composerStyles.chip}
              onLayout={({ nativeEvent: { layout } }) =>
                setChipSize({ width: layout.width, height: layout.height })
              }
            >
              <ComposerChip {...chip} />
            </View>
          </View>
          <View style={composerStyles.trailing}>
            <ComposerAction state={action} onAction={onAction} />
          </View>
        </View>
      </GlassSurface>
    </View>
  );
}

const CAPSULE_PADDING = spacing.xs;
const CAPSULE_RADIUS = ACTION_SIZE / 2 + CAPSULE_PADDING;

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
  surface: {
    borderRadius: CAPSULE_RADIUS,
    borderCurve: "continuous",
    padding: CAPSULE_PADDING,
  },
  outline: {
    ...StyleSheet.absoluteFill,
    borderRadius: CAPSULE_RADIUS,
    borderCurve: "continuous",
    borderWidth: 1,
  },
  leading: {
    position: "absolute",
    left: 0,
    right: ACTION_SIZE,
    bottom: 0,
    flexDirection: "row",
  },
  chip: { flexShrink: 1 },
  trailing: {
    position: "absolute",
    right: 0,
    bottom: 0,
  },
});
