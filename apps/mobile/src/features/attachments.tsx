import { useSyncExternalStore } from "react";
import { Alert } from "react-native";
import {
  MOST_DOCUMENTS,
  MOST_IMAGES,
  stagedKey,
  type AttachmentSource,
  type CommandPlace,
  type Staged,
} from "@crowbar/client-runtime";
import type { MenuItem, TrayItem } from "../components/ui";
import { useTheme } from "../design/tokens";
import { announcePoliteHint, promptForText, useAnnounced } from "../layout/platform";
import { useAccess, useMachineValue } from "../layout/session";
import { useWorkspaceLayout } from "../layout/workspace";
import { fileSize, openingLine } from "./content";

const UNSUPPORTED = "This machine can’t take attachments. Remove them to send.";

const nameOf = (item: Staged) =>
  item.kind === "quote" ? (openingLine(item.text) ?? "Quote") : item.name;

function menuItems(staged: readonly Staged[], hasCamera: boolean): MenuItem[] {
  const count = (kind: Staged["kind"]) => staged.filter((item) => item.kind === kind).length;
  const imagesFull = count("image") >= MOST_IMAGES;
  const full = imagesFull && count("document") >= MOST_DOCUMENTS;
  const image = { disabled: imagesFull, subtitle: imagesFull ? "Six images at most" : undefined };
  const sources: (MenuItem & { id: AttachmentSource })[] = [
    { id: "photos", title: "Photo library", icon: "photo.on.rectangle", ...image },
    ...(hasCamera
      ? [{ id: "camera" as const, title: "Take photo", icon: "camera", ...image }]
      : []),
    {
      id: "files",
      title: "Choose file",
      icon: "doc",
      disabled: full,
      subtitle: full ? "Six images and six files at most" : undefined,
    },
  ];
  return sources;
}

/** Nothing joins a message that is on its way, and nothing disappears without a word. */
export function sayBusy(title: string, mode: "Light" | "Dark") {
  Alert.alert(
    title,
    "A message is on its way, or files are still being added. Try again in a moment.",
    undefined,
    {
      userInterfaceStyle: mode === "Dark" ? "dark" : "light",
    },
  );
}

/** What a draft carries besides its text, ready for the composer that shows it. */
export function useAttachments(
  key: string,
  /** Whose commands a draft can name. */
  place: CommandPlace,
  /** The person adds something, so what failed before it is old news. */
  onAdd?: () => void,
) {
  const { machine, operate } = useAccess();
  const { outbox, commands } = machine;
  const { mode } = useTheme();
  const { closeInspectorAndRun } = useWorkspaceLayout();
  const supported = useMachineValue((state) => state.registration.features.includes("attachments"));
  const staged = useMachineValue(() => outbox.staged(key));
  const unsaved = useMachineValue((state) => state.unsavedDrafts.has(stagedKey(key)));
  const outgoing = useSyncExternalStore(outbox.subscribe, () => outbox.get(key));
  const unconfirmed = useMachineValue(() => outbox.unconfirmed(key));

  const held = useSyncExternalStore(commands.subscribe, () => outbox.heldBack(key, place));

  const status = outgoing?.status;
  const locked = status !== undefined && status !== "problem";
  const unsupported = staged.length > 0 && !supported;
  const failed = outgoing?.status === "problem" ? outgoing : undefined;
  const problem = failed?.message;
  // What ended an upload says it already.
  const reason = unsupported ? UNSUPPORTED : held === problem ? undefined : held;
  const under = status === "adding" ? "Adding…" : status === "uploading" ? "Uploading…" : undefined;
  const hint =
    outgoing?.status === "uploading"
      ? `${under} ${Math.floor((100 * outgoing.sent) / outgoing.total)}%`
      : (under ?? reason);
  // Without the share that is done, which would be said over and over.
  useAnnounced(under);
  useAnnounced(under || unsupported ? undefined : reason);

  async function added(work: Promise<void>) {
    onAdd?.();
    const before = new Set(outbox.staged(key).map(({ id }) => id));
    await work;
    const names = outbox.staged(key).flatMap((item) => (before.has(item.id) ? [] : [nameOf(item)]));
    if (names.length) announcePoliteHint(`Added ${names.join(", ")}`);
  }

  function comment(item: Extract<Staged, { kind: "quote" }>) {
    closeInspectorAndRun(() =>
      promptForText({
        title: "Comment on this quote",
        message: item.text.length > 200 ? item.text.slice(0, 200).trimEnd() + "…" : item.text,
        defaultValue: item.comment,
        confirmLabel: "Save",
        allowEmpty: true,
        appearance: mode,
        onConfirm: (text) => outbox.comment(key, item.id, text),
      }),
    );
  }

  function trayItem(item: Staged): TrayItem {
    const title = nameOf(item);
    const { id } = item;
    if (item.kind === "quote") {
      const detail = item.comment || "Add a comment";
      return {
        id,
        icon: "text.quote",
        title,
        detail,
        accessibilityLabel: `Quote, ${title}, ${detail}`,
        onPress: () => comment(item),
      };
    }
    const detail = fileSize(item.bytes);
    if (item.kind === "document")
      return { id, icon: "doc", title, detail, accessibilityLabel: `File, ${title}, ${detail}` };
    const image = outbox.thumbnail(item) ?? undefined;
    return { id, icon: "photo", image, title, accessibilityLabel: `Image, ${title}` };
  }

  const takes = supported && operate;
  return {
    /** For `ComposerBar`. */
    bar: {
      attach: takes
        ? {
            items: menuItems(staged, outbox.hasCamera),
            disabled: locked,
            onSelect: (source: string) =>
              closeInspectorAndRun(
                () => void added(outbox.choose(key, source as AttachmentSource)),
              ),
          }
        : undefined,
      tray: {
        items: staged.map(trayItem),
        locked,
        onRemove: (id: string) => outbox.remove(key, id),
      },
      takesFiles: takes && !locked,
      onFiles: (batch: string) => {
        const taken = outbox.takesMore(key);
        void added(outbox.add(key, batch));
        if (!taken) sayBusy("Could not add this", mode);
      },
    },
    attached: staged.length > 0,
    /** What the command menu has to know. */
    staged: {
      quotes: staged.some(({ kind }) => kind === "quote"),
      files: staged.some(({ kind }) => kind !== "quote"),
    },
    /** For VoiceOver, also where there is no room for the tray. */
    spoken:
      staged.length === 0
        ? ""
        : staged.length === 1
          ? ", 1 attachment"
          : `, ${staged.length} attachments`,
    unsaved,
    sending: status === "sending",
    uploading: status === "uploading",
    copying: status === "copying",
    cancels:
      status === "adding"
        ? ("adding" as const)
        : status === "uploading"
          ? ("sending" as const)
          : status === "copying"
            ? ("copy" as const)
            : null,
    cancel: () => outbox.cancel(key),
    hint,
    /** The host may have what this draft says. It stays beside any other problem. */
    unconfirmed,
    problem,
    /** What sending again would do about it. */
    next: failed?.next,
    blocked: unsupported || held !== undefined,
  };
}
