import { createContext, useContext, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Keyboard, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { TextInputState, type FocusedInput } from "react-native/react-private-interface";
import { requireNativeView } from "expo";
import { useTheme } from "../../design/tokens";
import { useDockRoom } from "./ComposerDock";
import { ComposerFocusContext } from "./PromptDock";

/** The keys of a hardware keyboard that a menu above the text can take over. */
export type MenuKey = "up" | "down" | "tab" | "return" | "escape";

/** Where the caret is. Text and caret change in one step, so a menu never blinks between keys. */
export interface Caret {
  /** The text it was in. Its offset is meant for no other. */
  readonly text: string;
  /** In UTF-16 units. */
  readonly at: number;
  readonly count: number;
  /** An edit put it here, not a tap or an arrow key. */
  readonly typed: boolean;
  /** A hardware keyboard is connected. */
  readonly hardware: boolean;
}

/** An edit for the text that a caret was in. It does nothing once there is newer text. */
export interface Replacement {
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly count: number;
}

export interface ComposerInputHandle {
  readonly replace: (edit: Replacement) => void;
}

/** `caret` is -1 for a selection, for text an input method still composes, and without focus. */
type CaretEvent = { count: number; caret: number; hardware: boolean };

interface NativeEditorHandle {
  replaceText: (from: number, to: number, text: string, count: number) => Promise<void>;
}

type NativeEditorProps = ViewProps & {
  ref?: Ref<NativeEditorHandle>;
  text: string;
  editCount: number;
  label: string;
  placeholder: string;
  textColor: string;
  placeholderColor: string;
  caretColor: string;
  editable: boolean;
  heightLimit: number;
  returnSubmits: boolean;
  menuKeys: readonly MenuKey[];
  takesFiles: boolean;
  onEdit: (event: NativeSyntheticEvent<CaretEvent & { text: string }>) => void;
  onCaret: (event: NativeSyntheticEvent<CaretEvent>) => void;
  onMenuKey: (event: NativeSyntheticEvent<{ key: MenuKey }>) => void;
  onEditorFocus?: (event: NativeSyntheticEvent<unknown>) => void;
  onEditorBlur?: () => void;
  onEditorSubmit?: () => void;
  onEditorFiles: (event: NativeSyntheticEvent<{ batch: string }>) => void;
};

const NativeEditor = requireNativeView<NativeEditorProps>("CrowbarComposerEditor", "Editor");

const MIN_HEIGHT = 44;
const MAX_HEIGHT = 128;
const NO_KEYS: readonly MenuKey[] = [];

/**
 * The native view. Tells React Native that it has the keyboard, as its own text input does. Without this a
 * tap on the transcript and `Keyboard.dismiss` would leave the keyboard up.
 */
function createEditor() {
  let view: NativeEditorHandle | null = null;
  let owner: FocusedInput | null = null;
  function release() {
    if (owner === null) return;
    TextInputState.blurInput(owner);
    TextInputState.unregisterInput(owner);
    owner = null;
  }
  return {
    take(input: FocusedInput) {
      owner = input;
      TextInputState.registerInput(input);
      TextInputState.focusInput(input);
    },
    release,
    /** The ref. It also releases, because an editor that goes while it has focus sends no blur. */
    attach(mounted: NativeEditorHandle | null) {
      view = mounted;
      return () => {
        view = null;
        release();
      };
    },
    replace({ from, to, text, count }: Replacement) {
      void view?.replaceText(from, to, text, count);
    },
  };
}

/** Whether plain Return on a hardware keyboard sends. A preference, so the app provides it. */
export const ReturnSendsContext = createContext(false);

/** The composer's text. Everything about editing belongs here, everything around it in the bar. */
export function ComposerInput({
  ref,
  value,
  onChangeText,
  onFocus,
  onBlur,
  onSubmit,
  takesFiles = false,
  onFiles,
  label,
  placeholder,
  editable = true,
  maxHeight = MAX_HEIGHT,
  menuKeys = NO_KEYS,
  onCaret,
  onMenuKey,
}: {
  readonly ref?: Ref<ComposerInputHandle>;
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  /** Command-Return on a hardware keyboard, or Return for those who chose that in Settings. */
  readonly onSubmit?: () => void;
  /** Whether images can be pasted and dropped now. Otherwise only text is accepted. */
  readonly takesFiles?: boolean;
  /** Can still come right after `takesFiles` has ended, and the batch has to be used up or dropped. */
  readonly onFiles?: (batch: string) => void;
  readonly label: string;
  readonly placeholder: string;
  readonly editable?: boolean;
  /** What the bar has left for the text. One line always shows. */
  readonly maxHeight?: number;
  readonly menuKeys?: readonly MenuKey[];
  /** Null when there is no single place to type at. */
  readonly onCaret?: (caret: Caret | null) => void;
  readonly onMenuKey?: (key: MenuKey) => void;
}) {
  const theme = useTheme();
  const returnSubmits = useContext(ReturnSendsContext);
  const [{ attach, take, release, replace }] = useState(createEditor);
  const room = useDockRoom();
  const dock = useContext(ComposerFocusContext);
  const [editCount, setEditCount] = useState(0);
  const edited = useRef({ text: "", count: 0 });
  useImperativeHandle(ref, () => ({ replace }), [replace]);

  function reportCaret(text: string, { count, caret, hardware }: CaretEvent, typed: boolean) {
    onCaret?.(caret < 0 ? null : { text, at: caret, count, typed, hardware });
  }

  return (
    <NativeEditor
      ref={attach}
      style={{ minHeight: MIN_HEIGHT }}
      text={value}
      editCount={editCount}
      label={label}
      placeholder={placeholder}
      textColor={theme.text.primary}
      placeholderColor={theme.text.muted}
      caretColor={theme.accent}
      editable={editable}
      // A few lines, and less where the keyboard leaves little room, but never less than one.
      heightLimit={Math.min(MAX_HEIGHT, room / 2, maxHeight)}
      returnSubmits={returnSubmits}
      menuKeys={menuKeys}
      takesFiles={takesFiles && editable}
      onEditorFiles={({ nativeEvent }) => onFiles?.(nativeEvent.batch)}
      onEdit={({ nativeEvent }) => {
        const { text, count } = nativeEvent;
        edited.current = { text, count };
        // The value goes first, because the count says that the value has caught up with the edit.
        onChangeText(text);
        setEditCount(count);
        reportCaret(text, nativeEvent, true);
      }}
      onCaret={({ nativeEvent }) => {
        // An edit can arrive that is not rendered yet. After that, the app may have set the value.
        const { text, count } = edited.current;
        reportCaret(count > editCount ? text : value, nativeEvent, false);
      }}
      onMenuKey={({ nativeEvent }) => onMenuKey?.(nativeEvent.key)}
      onEditorFocus={({ currentTarget }) => {
        take(currentTarget);
        dock.took(() => Keyboard.dismiss());
        onFocus?.();
      }}
      onEditorBlur={() => {
        release();
        dock.left();
        onCaret?.(null);
        onBlur?.();
      }}
      onEditorSubmit={onSubmit}
    />
  );
}
