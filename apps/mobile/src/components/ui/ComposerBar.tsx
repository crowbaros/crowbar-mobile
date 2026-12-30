import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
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
import {
  ComposerInput,
  type Caret,
  type ComposerInputHandle,
  type MenuKey,
  type Replacement,
} from "./ComposerInput";
import { ComposerMenu, type ComposerMenuState } from "./ComposerMenu";
import { ComposerTray, trayHeight, type TrayItem } from "./ComposerTray";
import { DockCoverContext, useDockRoom } from "./ComposerDock";
import {
  ACTION_SIZE,
  alwaysStacked,
  composerForm,
  formInRoom,
  type ComposerForm,
} from "./composerForm";
import { menuRoom } from "./dockArrangement";
import { GlassSurface } from "./Glass";
import { hasNativeUI, MenuTrigger, SFSymbol, type MenuItem } from "./NativeControls";
import { Notice } from "./primitives";
import { ComposerFocusContext } from "./PromptDock";

/** The line height of `ComposerInput`, and the space it leaves above and below its text. */
const TEXT_LINE = 20;
const TEXT_PADDING = 24;
const HINT_LINE = 16;
/** Where the chip is among the capsule's children. */
const CHIP_PART = 1;
const CAPSULE_PADDING = spacing.xs;
const CAPSULE_RADIUS = ACTION_SIZE / 2 + CAPSULE_PADDING;

type NativeCapsuleProps = ViewProps & {
  form: string;
  crossedWidth: number;
  crossedPart: number;
  outlineColor: string;
  outlineRadius: number;
};

const NativeCapsule = hasNativeUI
  ? requireNativeView<NativeCapsuleProps>("CrowbarNativeUI", "ComposerCapsule")
  : null;

/** Glides its direct children to their new places when it changes size or form or the chip does. */
function Capsule({
  form,
  chipWidth,
  focused,
  onWidth,
  children,
}: {
  /** Empty until everything it depends on is measured, because what moves before that must not show. */
  readonly form: ComposerForm | "compact" | "";
  readonly chipWidth: number;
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
      form={form}
      crossedWidth={chipWidth}
      crossedPart={CHIP_PART}
      outlineColor={focused ? theme.focus : theme.border.subtle}
      outlineRadius={CAPSULE_RADIUS}
      {...layout}
    >
      {children}
    </NativeCapsule>
  );
}

/** What completes the word at the caret. A `Replacement` it gives goes into the text. */
export interface ComposerCompletion {
  readonly menu: ComposerMenuState | null;
  readonly onCaret: (caret: Caret | null) => void;
  readonly onKey: (key: MenuKey) => Replacement | null;
  readonly onPick: (id: string) => Replacement | null;
  readonly onClose: () => void;
  /** Whether a menu would fit now. Without room there is nothing to ask the host for, or to say. */
  readonly onRoom: (fits: boolean) => void;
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
  onSubmit,
  attach,
  tray,
  takesFiles,
  onFiles,
  error,
  completion,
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
  /** A hardware keyboard sends. The draft may be newer than the one this was rendered with. */
  readonly onSubmit: () => void;
  /** Ways to add something to the message. */
  readonly attach?: {
    readonly items: readonly MenuItem[];
    readonly disabled: boolean;
    readonly onSelect: (id: string) => void;
  };
  readonly tray?: {
    readonly items: readonly TrayItem[];
    readonly locked: boolean;
    readonly onRemove: (id: string) => void;
  };
  /** Both as in `ComposerInput`. */
  readonly takesFiles?: boolean;
  readonly onFiles?: (batch: string) => void;
  readonly error?: string;
  readonly completion?: ComposerCompletion;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const dockRoom = useDockRoom();
  const room = dockRoom - 2 * CAPSULE_PADDING;
  const input = useRef<ComposerInputHandle>(null);
  const { cover } = useContext(DockCoverContext);
  const [height, setHeight] = useState(0);
  const { above } = useContext(ComposerFocusContext);
  const place =
    height > 0 && above !== null
      ? menuRoom({ room: dockRoom, composer: height + above, fontScale })
      : null;
  const menu = place && completion?.menu;
  const covers = Boolean(menu) && above === 0;

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tell the dock, which lays out what the menu lies over
  useLayoutEffect(() => {
    if (!covers) return;
    cover(true);
    return () => cover(false);
  }, [covers, cover]);

  const fits = place !== null;
  const onRoom = completion?.onRoom;
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tell whoever asks the host whether what was laid out leaves room
  useLayoutEffect(() => onRoom?.(fits), [onRoom, fits]);

  function apply(edit: Replacement | null | undefined) {
    if (edit) input.current?.replace(edit);
  }

  /** What the person sends is settled, and how that goes shows where the menu was. */
  function send(run: () => void) {
    completion?.onClose();
    run();
  }

  const [focused, setFocused] = useState(false);
  const [row, setRow] = useState(0);
  const [chipSize, setChipSize] = useState({ width: 0, height: ACTION_SIZE });
  const [placeholderWidth, setPlaceholderWidth] = useState(0);
  const [draftWidth, setDraftWidth] = useState<number | null>(null);
  const [form, setForm] = useState<ComposerForm>(value.length > 24 ? "stacked" : "row");

  const stacks = alwaysStacked(value);
  const ruled = value !== "" && !stacks;
  // The next draft must not be judged by the width of the last one that was laid out.
  if (!ruled && draftWidth !== null) setDraftWidth(null);
  // Without a draft the placeholder's width is already known, so a send that clears many lines
  // changes the height and the form in one commit.
  const text = value ? draftWidth : placeholderWidth;
  const placed = row > 0 && chipSize.width > 0;
  const fitted =
    placed && placeholderWidth > 0 && text !== null
      ? composerForm(form, {
          row,
          chip: chipSize.width,
          text,
          empty: value === "",
          padding: 2 * spacing.sm,
          fontScale,
        })
      : null;
  const wanted = stacks ? "stacked" : (fitted ?? form);
  if (wanted !== form) setForm(wanted);
  const [settled, setSettled] = useState(false);
  if (!settled && placed && (stacks || fitted)) setSettled(true);

  const line = Math.max(ACTION_SIZE, Math.ceil(TEXT_LINE * fontScale) + TEXT_PADDING);
  const toolbar = Math.max(chipSize.height, line);
  const oneNote = Math.ceil(HINT_LINE * fontScale) + spacing.xs;
  const hintHeight = statusHint ? oneNote : 0;
  const attached = tray?.items.length ?? 0;
  const { shown, hinted, trayed, counted } = formInRoom(wanted, {
    room,
    line,
    toolbar,
    hint: hintHeight,
    tray: attached ? trayHeight(fontScale) : 0,
    count: oneNote,
  });
  const textRoom = room - (trayed ? trayHeight(fontScale) : counted ? oneNote : 0);
  const hint = hinted ? hintHeight : 0;
  const compact = shown === "compact";
  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      // Around the text as well, where VoiceOver usually is while the menu is open. Without a menu
      // the gesture has to go on to the screen, which it leaves.
      onAccessibilityEscape={menu ? completion?.onClose : undefined}
      onLayout={({ nativeEvent }) => setHeight(nativeEvent.layout.height)}
      style={composerStyles.wrapper}
    >
      {error ? <Notice text={error} tone="error" /> : null}
      <View accessibilityElementsHidden pointerEvents="none" style={composerStyles.ruler}>
        <Text
          style={composerStyles.measure}
          onLayout={({ nativeEvent }) => setPlaceholderWidth(nativeEvent.layout.width)}
        >
          {placeholder}
        </Text>
        {ruled ? (
          <Text
            style={composerStyles.measure}
            onLayout={({ nativeEvent }) => setDraftWidth(nativeEvent.layout.width)}
          >
            {value}
          </Text>
        ) : null}
      </View>
      <Capsule
        form={settled ? shown : ""}
        chipWidth={chipSize.width}
        focused={focused}
        onWidth={(width) => setRow(width - 2 * CAPSULE_PADDING)}
      >
        <GlassSurface style={composerStyles.surface} />
        {/* The chip and the button keep their place at the bottom in both forms. */}
        <View
          pointerEvents="box-none"
          collapsable={false}
          style={[composerStyles.leading, { minHeight: toolbar }]}
        >
          {/* Laid out even where it does not show, because its size decides whether it can. */}
          <View
            pointerEvents={compact ? "none" : "auto"}
            accessibilityElementsHidden={compact}
            style={[composerStyles.chip, compact && { opacity: 0 }]}
            onLayout={({ nativeEvent: { layout } }) =>
              setChipSize({ width: layout.width, height: layout.height })
            }
          >
            {attach ? (
              <MenuTrigger
                accessibilityLabel="Add attachment"
                items={attach.items}
                disabled={attach.disabled}
                onSelect={attach.onSelect}
              >
                <View style={composerStyles.add}>
                  <SFSymbol name="plus" size={18} weight="medium" />
                </View>
              </MenuTrigger>
            ) : null}
            <View style={composerStyles.model}>
              <ComposerChip
                {...chip}
                afterAdd={attach !== undefined}
                onPress={() => {
                  // It would stay up over the sheet, which has nothing to type in at first.
                  Keyboard.dismiss();
                  chip.onPress();
                }}
              />
            </View>
          </View>
        </View>
        {tray && trayed ? (
          <View collapsable={false}>
            <ComposerTray
              {...tray}
              fontScale={fontScale}
              room={row}
              inset={CAPSULE_PADDING}
              corner={CAPSULE_RADIUS}
            />
          </View>
        ) : null}
        {counted ? (
          <Text
            // The input's own label says it too.
            accessible={false}
            style={[composerStyles.statusHint, { color: theme.text.primary }]}
          >
            {attached === 1 ? "1 attachment" : `${attached} attachments`}
          </Text>
        ) : null}
        {statusHint && hinted ? (
          <Text
            // The input may already be named by it, and VoiceOver should say it once.
            accessible={!inputLabel.includes(statusHint)}
            style={[composerStyles.statusHint, { color: theme.text.primary }]}
          >
            {statusHint}
          </Text>
        ) : null}
        {/* The text stays the same view, so focus, selection and dictation go on. In the row it
              always has one line, whatever height the input still reports for the last text. Never
              collapsable, because React Native drops a view that draws nothing, and the input would
              lose focus as it moved to another parent. */}
        <View
          collapsable={false}
          style={
            shown === "row"
              ? {
                  height: line,
                  overflow: "hidden",
                  marginVertical: (toolbar - line) / 2,
                  marginLeft: chipSize.width,
                  marginRight: ACTION_SIZE,
                }
              : compact
                ? { marginRight: ACTION_SIZE }
                : { marginBottom: toolbar }
          }
        >
          <ComposerInput
            ref={input}
            menuKeys={menu?.keys}
            onCaret={completion?.onCaret}
            onMenuKey={(key) => apply(completion?.onKey(key))}
            label={inputLabel}
            placeholder={placeholder}
            editable={editable}
            maxHeight={shown === "stacked" ? textRoom - toolbar - hint : textRoom}
            value={value}
            onChangeText={onChangeText}
            onFocus={() => {
              setFocused(true);
              onFocus?.();
            }}
            onBlur={() => setFocused(false)}
            onSubmit={() => send(onSubmit)}
            takesFiles={takesFiles}
            onFiles={onFiles}
          />
        </View>
        <View
          collapsable={false}
          style={[composerStyles.trailing, { height: compact ? line : toolbar }]}
        >
          <ComposerAction state={action} onAction={(id) => send(() => onAction(id))} />
        </View>
      </Capsule>
      {menu && place && completion ? (
        <ComposerMenu
          menu={menu}
          {...place}
          gap={place.gap + (above ?? 0)}
          onPick={(id) => apply(completion.onPick(id))}
        />
      ) : null}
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
    lineHeight: HINT_LINE,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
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
  chip: { maxWidth: "100%", flexDirection: "row", alignItems: "center" },
  add: { width: ACTION_SIZE, height: ACTION_SIZE, alignItems: "center", justifyContent: "center" },
  model: { flexShrink: 1 },
  trailing: {
    position: "absolute",
    right: CAPSULE_PADDING,
    bottom: CAPSULE_PADDING,
    justifyContent: "center",
  },
});
