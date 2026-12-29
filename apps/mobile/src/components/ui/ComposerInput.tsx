import { createContext, useContext, useState, type Ref } from "react";
import { Keyboard, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { TextInputState, type FocusedInput } from "react-native/react-private-interface";
import { requireNativeView } from "expo";
import { useTheme } from "../../design/tokens";
import { useDockRoom } from "./ComposerDock";
import { ComposerFocusContext } from "./PromptDock";

type NativeEditorProps = ViewProps & {
  ref?: Ref<unknown>;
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
  onEdit: (event: NativeSyntheticEvent<{ text: string; count: number }>) => void;
  onEditorFocus?: (event: NativeSyntheticEvent<unknown>) => void;
  onEditorBlur?: () => void;
  onEditorSubmit?: () => void;
};

const NativeEditor = requireNativeView<NativeEditorProps>("CrowbarComposerEditor", "Editor");

const MIN_HEIGHT = 44;
const MAX_HEIGHT = 128;

/**
 * Tells React Native that the editor has the keyboard, as its own text input does. Without this a
 * tap on the transcript and `Keyboard.dismiss` would leave the keyboard up.
 */
function keyboardOwner() {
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
    /** A ref, because an editor that goes while it has focus sends no blur. */
    untilUnmount: () => release,
  };
}

/** Whether plain Return on a hardware keyboard sends. A preference, so the app provides it. */
export const ReturnSendsContext = createContext(false);

/** The composer's text. Everything about editing belongs here, everything around it in the bar. */
export function ComposerInput({
  value,
  onChangeText,
  onFocus,
  onBlur,
  onSubmit,
  label,
  placeholder,
  editable = true,
  maxHeight = MAX_HEIGHT,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  /** Command-Return on a hardware keyboard, or Return for those who chose that in Settings. */
  readonly onSubmit?: () => void;
  readonly label: string;
  readonly placeholder: string;
  readonly editable?: boolean;
  /** What the bar has left for the text. One line always shows. */
  readonly maxHeight?: number;
}) {
  const theme = useTheme();
  const returnSubmits = useContext(ReturnSendsContext);
  const [{ take, release, untilUnmount }] = useState(keyboardOwner);
  const room = useDockRoom();
  const dock = useContext(ComposerFocusContext);
  const [editCount, setEditCount] = useState(0);

  return (
    <NativeEditor
      ref={untilUnmount}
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
      onEdit={({ nativeEvent: { text, count } }) => {
        // The value goes first, because the count says that the value has caught up with the edit.
        onChangeText(text);
        setEditCount(count);
      }}
      onEditorFocus={({ currentTarget }) => {
        take(currentTarget);
        dock.took(() => Keyboard.dismiss());
        onFocus?.();
      }}
      onEditorBlur={() => {
        release();
        dock.left();
        onBlur?.();
      }}
      onEditorSubmit={onSubmit}
    />
  );
}
