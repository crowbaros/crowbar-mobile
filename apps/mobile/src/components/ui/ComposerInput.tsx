import { createContext, useContext, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { useTheme } from "../../design/tokens";
import { useDockRoom } from "./ComposerDock";
import { ComposerFocusContext } from "./PromptDock";

type NativeEditorHandle = {
  readonly focusEditor: () => Promise<void>;
  readonly blurEditor: () => Promise<void>;
};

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
  maxHeight: number;
  returnSubmits: boolean;
  onEdit: (event: NativeSyntheticEvent<{ text: string; count: number }>) => void;
  onEditorFocus?: () => void;
  onEditorBlur?: () => void;
  onEditorSubmit?: () => void;
  onNaturalHeight?: (event: NativeSyntheticEvent<{ height: number }>) => void;
};

const NativeEditor = requireNativeView<NativeEditorProps>("CrowbarComposerEditor", "Editor");

const MIN_HEIGHT = 44;
const MAX_HEIGHT = 128;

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
  onContentHeight,
  label,
  placeholder,
  editable = true,
  maxHeight,
}: {
  readonly ref?: Ref<{ readonly focus: () => void; readonly blur: () => void }>;
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onFocus?: () => void;
  readonly onBlur?: () => void;
  /** Command-Return on a hardware keyboard, or Return for those who chose that in Settings. */
  readonly onSubmit?: () => void;
  /** The height all of the text needs, which can be more than `maxHeight`. */
  readonly onContentHeight?: (height: number) => void;
  readonly label: string;
  readonly placeholder: string;
  readonly editable?: boolean;
  /** By default a few lines, and less where the keyboard leaves little room. */
  readonly maxHeight?: number;
}) {
  const theme = useTheme();
  const returnSubmits = useContext(ReturnSendsContext);
  const editor = useRef<NativeEditorHandle>(null);
  const room = useDockRoom();
  const dock = useContext(ComposerFocusContext);
  const [editCount, setEditCount] = useState(0);

  useImperativeHandle(ref, () => ({
    focus: () => void editor.current?.focusEditor(),
    blur: () => void editor.current?.blurEditor(),
  }));

  return (
    <NativeEditor
      ref={editor}
      style={{ minHeight: MIN_HEIGHT }}
      text={value}
      editCount={editCount}
      label={label}
      placeholder={placeholder}
      textColor={theme.text.primary}
      placeholderColor={theme.text.muted}
      caretColor={theme.accent}
      editable={editable}
      maxHeight={maxHeight ?? Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, room / 2))}
      returnSubmits={returnSubmits}
      onEdit={({ nativeEvent: { text, count } }) => {
        // The value goes first, because the count says that the value has caught up with the edit.
        onChangeText(text);
        setEditCount(count);
      }}
      onEditorFocus={() => {
        dock.took(() => void editor.current?.blurEditor());
        onFocus?.();
      }}
      onEditorBlur={() => {
        dock.left();
        onBlur?.();
      }}
      onEditorSubmit={onSubmit}
      onNaturalHeight={
        onContentHeight && (({ nativeEvent }) => onContentHeight(nativeEvent.height))
      }
    />
  );
}
