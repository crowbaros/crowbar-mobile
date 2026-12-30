import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Alert } from "react-native";
import type { MessagePart, Turn } from "@crowbar/contracts";
import { MoreButton, type MenuItem } from "../components/ui";
import { useTheme } from "../design/tokens";
import { announcePoliteHint } from "../layout/platform";
import { useAccess, useMachineValue } from "../layout/session";
import { sayBusy } from "./attachments";
import { openingWords } from "./content";
import { useWholeText, type TurnRef } from "./disclosures";
import { ownWords } from "./messageParts";
import { createReader } from "./quoting";
import { useRecovery, type Recovery } from "./recovery";
import { attachmentsOf } from "./steerPart";
import { useForkState, useThreadActions, type OpenFork } from "./threadActions";
import type { CopySource, useTextCopy } from "./TurnCopy";

type Forking = {
  readonly disabled: boolean;
  /** The message whose rest is on its way, to be edited. */
  readonly reading: string | undefined;
  readonly branch: (turn: TurnRef, part: MessagePart) => void;
  readonly edit: (turn: TurnRef, part: MessagePart, source: CopySource) => void;
};

const ForkContext = createContext<Forking | undefined>(undefined);

const partName = (turn: TurnRef, part: MessagePart) => JSON.stringify([turn.turn, part]);

/** Decides once for the whole thread whether its messages and replies can start a fork. */
export function ForkProvider({
  thread,
  watching,
  onFork,
  onNewThread,
  children,
}: {
  readonly thread: string;
  /** The thread is in front. What is still being read is dropped when that ends. */
  readonly watching: boolean;
  readonly onFork: OpenFork;
  readonly onNewThread: () => void;
  readonly children: ReactNode;
}) {
  const { machine, live } = useAccess();
  const { mode } = useTheme();
  const { forkAt } = useThreadActions();
  const fork = useForkState();
  const readWhole = useWholeText();
  const offered = useMachineValue(
    ({ registration: { features, scopes }, transport, snapshot }) =>
      transport !== "revoked" &&
      features.includes("history") &&
      scopes.includes("lever:operate") &&
      // Lever forks no delegate.
      snapshot.threads.some(
        ({ id, archived, delegation }) => id === thread && !archived && !delegation,
      ),
  );
  const [reader] = useState(createReader);
  const reading = useSyncExternalStore(reader.subscribe, reader.reading);

  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- a message still being read from the desktop must not be edited once this thread is left, archived or out of reach
  useEffect(() => () => reader.drop(), [reader, watching, thread, machine, offered]);

  const ask = (title: string, message: string, confirm?: { text: string; onPress: () => void }) =>
    Alert.alert(
      title,
      message,
      confirm && [
        { text: "Cancel", style: "cancel" },
        { ...confirm, style: "destructive" },
      ],
      { userInterfaceStyle: mode === "Dark" ? "dark" : "light" },
    );

  /** There is nothing before a thread's first message, so it starts a new thread instead. */
  function startOver(text: string, sayLeft: () => void) {
    const { outbox } = machine;
    const { drafts, newThread, snapshot } = machine.getState();
    if (newThread === "sending" || !outbox.takesMore("new"))
      return sayBusy("Could not edit this message", mode);
    const project = snapshot.threads.find(({ id }) => id === thread)?.project ?? null;
    function replace() {
      if (!outbox.takesMore("new")) return sayBusy("Could not edit this message", mode);
      for (const { id } of outbox.staged("new")) outbox.remove("new", id);
      machine.draft("new", "");
      machine.draft("new", text);
      machine.chooseNewThread({ project });
      onNewThread();
      sayLeft();
    }
    if (!drafts.get("new")?.trim() && !outbox.staged("new").length) return replace();
    ask("Replace your unsent new thread?", "Its text and attachments are removed.", {
      text: "Replace",
      onPress: replace,
    });
  }

  function edit(turn: TurnRef, part: MessagePart, source: CopySource) {
    const record = machine.threadTurns(thread).byId.get(turn.turn);
    const hadFiles = record !== undefined && attachmentsOf(record, part).length > 0;
    function sayLeft() {
      if (hadFiles) announcePoliteHint("Attachments stay in the original thread.");
    }
    async function go(text: string) {
      if (turn.turn === "1" && part.type === "message") return startOver(text, sayLeft);
      if (await forkAt({ thread, turn: turn.turn, part, before: true }, text, onFork)) sayLeft();
    }
    if (!source.source || !source.cut) return void go(source.text);
    const cut = source;
    void reader.read(
      partName(turn, part),
      (wanted) => readWhole(turn, cut.source, cut, wanted),
      (whole) => {
        if (whole !== undefined) return void go(whole);
        ask("Could not load the whole message", "Nothing was forked. Try again.");
      },
    );
  }

  const value: Forking = {
    disabled: !live || fork?.status === "asked" || fork?.status === "again",
    reading,
    branch: (turn, part) =>
      void forkAt({ thread, turn: turn.turn, part, before: false }, "", onFork),
    edit,
  };
  return (
    <ForkContext.Provider value={offered ? value : undefined}>{children}</ForkContext.Provider>
  );
}

/** A text can have no words to tell it by, such as one that is only a rule. */
const moreLabel = (noun: string, words: string) =>
  words ? `More for ${noun}, ${words}` : `More for ${noun}`;

const branchItem = (disabled: boolean): MenuItem => ({
  id: "branch",
  title: "Branch from here",
  icon: "arrow.triangle.branch",
  disabled,
});

/** Stands after the controls below a completed reply. */
export function ReplyMenu({ turn, text }: { readonly turn: TurnRef; readonly text: string }) {
  const forking = useContext(ForkContext);
  if (!forking || !text.trim()) return null;
  return (
    <MoreButton
      label={moreLabel("reply", openingWords(text))}
      place="below"
      items={[branchItem(forking.disabled)]}
      onSelect={() => forking.branch(turn, { type: "reply" })}
    />
  );
}

type MessageMenuProps = {
  readonly turn: TurnRef;
  readonly part: MessagePart | undefined;
  readonly source: CopySource;
  readonly copy: ReturnType<typeof useTextCopy>;
  readonly fallback: ReactNode;
};

/** The same for the message of a failed turn, which the host can offer to send again. */
export function FailedMessageMenu({
  failed,
  ...menu
}: MessageMenuProps & { readonly failed: Turn }) {
  return <MessageMenu {...menu} retry={useRecovery(failed).retry} />;
}

/** Stands beside a message in place of its copy control, or gives `fallback` where nothing can be forked. */
export function MessageMenu({
  turn,
  part,
  source,
  copy,
  fallback,
  retry,
}: MessageMenuProps & { readonly retry?: Recovery["retry"] }) {
  const forking = useContext(ForkContext);
  if (!forking || !part) return fallback;
  const { disabled, reading } = forking;
  const words = openingWords(ownWords(source.text));
  const noun = part.type === "steer" ? "follow-up" : "message";
  return (
    <MoreButton
      label={moreLabel(noun, words)}
      place="beside"
      loading={copy.loading || reading === partName(turn, part)}
      confirmed={copy.copied}
      items={[
        ...(retry
          ? [
              {
                id: "retry",
                title: "Retry",
                icon: "arrow.clockwise",
                disabled: retry.disabled || retry.underWay,
              },
            ]
          : []),
        { id: "copy", title: "Copy message", icon: "doc.on.doc" },
        {
          id: "edit",
          title: "Edit in fork",
          icon: "pencil",
          disabled: disabled || reading !== undefined || !source.text.trim(),
        },
        branchItem(disabled),
      ]}
      onSelect={(id) => {
        if (id === "retry") retry?.run();
        else if (id === "copy") copy.run();
        else if (id === "edit") forking.edit(turn, part, source);
        else forking.branch(turn, part);
      }}
    />
  );
}
