import { Platform, StyleSheet, type NativeSyntheticEvent, type ViewProps } from "react-native";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../design/tokens";
import type { LineCounts } from "./ChangedFileRow";
import { useCopy } from "./CopyButton";
import {
  copyLines,
  createPainter,
  encodeRows,
  parseDiff,
  syntaxKinds,
  type DiffContent,
} from "./diffDocument";
import { languageOfPath } from "./highlight";
import { splitPath } from "./visibleText";

const native =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<{
        openDiff(rows: string): string;
        paintDiff(id: string, spans: number[]): void;
        closeDiff(id: string): void;
      }>("CrowbarReviewDiff")
    : null;

/** False in a development client from before this view, which then keeps the plain list of files. */
export const canReviewDiffs = native != null;

export type DiffDocument = {
  /** Names the native copy that is drawn. */
  readonly id: string;
  readonly content: DiffContent;
  readonly painter: ReturnType<typeof createPainter>;
};

/** Parses diffs in JS and leaves their rows with the native view's module. */
export const diffDocuments = {
  open(path: string, diff: string) {
    if (!native) throw new Error("The diff view is missing.");
    const content = parseDiff(diff);
    const id = native.openDiff(encodeRows(content));
    const painter = createPainter(content, languageOfPath(path), (spans) =>
      native.paintDiff(id, spans),
    );
    const document: DiffDocument = { id, content, painter };
    return { document, bytes: 8 * diff.length + 120 * content.rows.length };
  },
  release({ id, painter }: DiffDocument) {
    painter.stop();
    native?.closeDiff(id);
  },
};

export type ReviewFile = {
  readonly key: string;
  readonly path: string;
  readonly icon: string;
  readonly kind: string;
  readonly tone: "added" | "muted" | "danger";
  readonly document?: DiffDocument;
  /** The document is only the start of the diff. */
  readonly partial: boolean;
  readonly counts?: LineCounts | string;
  readonly note?: string;
  /** A button below the note. */
  readonly action?: string;
  readonly folded: boolean;
};

/** A row of a file, and how far it has gone past the file's header. Row -1 is the header. */
export type ReviewPlace = { readonly key: string; readonly row: number; readonly offset: number };

type Keyed = { readonly key: string };
type Rows = Keyed & { readonly first: number; readonly last: number };
type Handler<Event> = (event: NativeSyntheticEvent<Event>) => void;

const NativeReviewDiff = native
  ? requireNativeView<
      ViewProps & {
        files: readonly Record<string, unknown>[];
        colors: Record<string, string | readonly string[]>;
        start: ReviewPlace | null;
        jump: (Keyed & { readonly id: number }) | null;
        footnote: string;
        bottomInset: number;
        onVisible: Handler<{ files: readonly Rows[] }>;
        onPlace: Handler<ReviewPlace>;
        onToggleFile: Handler<Keyed>;
        onRetry: () => void;
        onCopyLines: Handler<Rows>;
        onCopyPath: Handler<Keyed>;
        onCopyDiff: Handler<Keyed>;
      }
    >("CrowbarReviewDiff")
  : null;

/** The diffs of several files in one native list that scrolls by itself. */
export function ReviewDiff({
  files,
  start,
  jump,
  footnote,
  onVisible,
  onPlace,
  onToggle,
  onRetry,
}: {
  readonly files: readonly ReviewFile[];
  /** Read once, when this mounts. */
  readonly start: ReviewPlace | null;
  /** Goes to a file whenever `id` changes. */
  readonly jump: { readonly key: string; readonly id: number } | null;
  readonly footnote: string;
  readonly onVisible: (keys: readonly string[]) => void;
  readonly onPlace: (place: ReviewPlace) => void;
  readonly onToggle: (key: string) => void;
  readonly onRetry: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { copy } = useCopy();
  if (!NativeReviewDiff) return null;
  const find = (key: string) => files.find((file) => file.key === key);
  return (
    <NativeReviewDiff
      style={paneStyles.pane}
      files={files.map(({ path, document, partial, tone, counts, ...file }) => ({
        ...file,
        ...splitPath(path),
        tone: tone === "danger" ? "deleted" : tone,
        document: document?.id,
        copyDiff: document?.content.rows.length
          ? partial
            ? "Copy partial diff"
            : "Copy diff"
          : undefined,
        ...(typeof counts === "string" ? { counts } : counts),
      }))}
      colors={{
        ...theme.diff,
        canvas: theme.bg.canvas,
        surface: theme.bg.surface,
        pressed: theme.bg.pressed,
        selected: theme.bg.accentSurface,
        primary: theme.text.primary,
        muted: theme.text.muted,
        border: theme.border.subtle,
        accent: theme.accent,
        syntax: syntaxKinds.map((kind) => theme.syntax[kind]),
      }}
      start={start}
      jump={jump}
      footnote={footnote}
      bottomInset={insets.bottom}
      onVisible={({ nativeEvent }) => {
        for (const { key, first, last } of nativeEvent.files)
          if (first <= last) find(key)?.document?.painter.show(first, last);
        onVisible(nativeEvent.files.map(({ key }) => key));
      }}
      onPlace={({ nativeEvent: { key, row, offset } }) => onPlace({ key, row, offset })}
      onToggleFile={({ nativeEvent }) => onToggle(nativeEvent.key)}
      onRetry={() => onRetry()}
      onCopyLines={({ nativeEvent: { key, first, last } }) => {
        const content = find(key)?.document?.content;
        if (content) void copy(copyLines(content, first, last));
      }}
      onCopyPath={({ nativeEvent }) => {
        const file = find(nativeEvent.key);
        if (file) void copy(file.path);
      }}
      onCopyDiff={({ nativeEvent }) => {
        const file = find(nativeEvent.key);
        const content = file?.document?.content;
        if (content)
          void copy(content.source, file.partial ? "Copied the partial diff" : undefined);
      }}
    />
  );
}

const paneStyles = StyleSheet.create({ pane: { flex: 1 } });
