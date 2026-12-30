import { useEffect, useState, useSyncExternalStore } from "react";
import type { CommandList } from "@crowbar/client-runtime";
import type { Command } from "@crowbar/contracts";
import type { Caret, ComposerCompletion, MenuKey } from "../components/ui";
import { announcePoliteHint, useAnnounced } from "../layout/platform";
import { useHost, useMachineValue } from "../layout/session";
import {
  commandNote,
  heldBack,
  insertion,
  matching,
  typedName,
  wordAt,
  type Staged,
  type Word,
} from "./commandMenu";

/** The host can list a thousand. Nobody scrolls that far with a keyboard at hand. */
const MOST_ROWS = 40;
const NOTHING_STAGED: Staged = { quotes: false, files: false };
const none: readonly Command[] = [];

/** What the menu says below its rows, or instead of them. Without either there is no menu. */
function menuNote(list: CommandList | undefined, word: Word, staged: Staged, found: number) {
  if (found > MOST_ROWS) return "Keep typing to see more.";
  if (found > 0) {
    if (list?.status === "asking") return "Looking for more commands…";
    return list?.more ? "Only the first 1,024 commands are listed." : undefined;
  }
  const command = word.sigil === "/" && word.alone;
  // Rows that were there for any word must not just vanish.
  const vanished = matching(list?.dropped ?? none, word, staged).length > 0;
  if (list?.status === "failed" && (command || vanished))
    return list.problem ?? `Could not load commands. Type ${word.sigil} again to retry.`;
  // Anything else that nothing matches is more likely not a command at all.
  if (!command || word.query || word.tail) return undefined;
  if (list?.status !== "ready") return "Loading commands…";
  return matching(list.commands, word, NOTHING_STAGED).length > 0
    ? "None of this harness’s commands can go with what is attached."
    : "This harness has no commands.";
}

/** Offers the harness's commands and skills at the caret of a composer. */
export function useCommandMenu({
  thread,
  instance,
  draft,
  staged = NOTHING_STAGED,
}: {
  /** One of the two, or neither while the harness is not known yet. */
  readonly thread: string | null;
  readonly instance: string | null;
  readonly draft: string;
  readonly staged?: Staged;
}): {
  readonly completion?: ComposerCompletion;
  readonly note?: string;
  /** Why the draft must not go out as it stands now, however it came to that. */
  readonly held?: string;
  /** The same for text that this has yet to show. */
  readonly holds: (text: string) => boolean;
} {
  const { machine, live } = useHost();
  const supported = useMachineValue((state) => state.registration.features.includes("commands"));
  const [caret, setCaret] = useState<Caret | null>(null);
  const [fits, setFits] = useState(false);
  const [closed, setClosed] = useState<Caret | null>(null);
  /** The row the arrow keys went to, until the caret moves or the menu closes. */
  const [chosen, setChosen] = useState<string | null>(null);
  const { commands } = machine;
  const list = useSyncExternalStore(commands.subscribe, () => commands.get({ thread, instance }));

  const usable = live && supported && (thread ?? instance) !== null;
  const open = usable && fits && caret !== closed;
  // The draft can be a step ahead of the caret, so the word comes from the text the caret was in.
  const word = open && caret ? wordAt(caret.text, caret.at) : null;
  // A saved draft can hold a command that no menu was ever open for.
  const written = usable && staged.files && !staged.quotes ? draft.trim() : "";
  const wanted = word !== null || wordAt(written, written.length)?.sigil === "/";
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- keep the host's list fresh while the menu is wanted
  useEffect(() => {
    if (wanted) return commands.watch({ thread, instance });
  }, [wanted, commands, thread, instance]);

  const found = word ? matching(list?.commands ?? none, word, staged) : [];
  const rows = found.slice(0, MOST_ROWS);
  const note = word ? menuNote(list, word, staged, found.length) : undefined;
  const moved = rows.some((row) => typedName(row) === chosen);
  const highlighted = moved && chosen ? chosen : rows[0] && typedName(rows[0]);
  const count = rows.length === 1 ? "1 match" : `${rows.length} matches`;
  // The rest is not on screen, however far the list is scrolled.
  const matches = found.length > rows.length ? `The first ${count}` : count;
  useAnnounced(rows.length > 0 ? matches : note);

  const listed = usable ? (list?.commands ?? none) : none;
  const held = heldBack(listed, draft, staged);
  const holds = (text: string) => heldBack(listed, text, staged) !== undefined;
  useAnnounced(held);

  if (!supported) return { holds };

  const keys: MenuKey[] = ["escape"];
  if (rows.length > 0) {
    keys.push("tab");
    // After a tap into an old word these still belong to the text.
    if (caret?.typed || moved) keys.push("up", "down");
    if ((word?.alone && caret?.typed) || moved) keys.push("return");
  }

  function pick(id: string | undefined) {
    const command = rows.find((row) => typedName(row) === id);
    if (!word || !caret || !command) return null;
    announcePoliteHint(`${typedName(command)} added`);
    return { ...insertion(caret.text, word, command), count: caret.count };
  }

  function move(step: 1 | -1) {
    const at = rows.findIndex((row) => typedName(row) === highlighted);
    const next = rows[Math.min(Math.max(at + step, 0), rows.length - 1)];
    if (!next) return;
    setChosen(typedName(next));
    announcePoliteHint([typedName(next), next.description].filter(Boolean).join(", "));
  }

  function moveCaret(to: Caret | null) {
    setCaret(to);
    setChosen(null);
  }

  function close() {
    setClosed(caret);
    setChosen(null);
  }

  return {
    note: commandNote(listed, draft, staged),
    held,
    holds,
    completion: {
      menu:
        word && (rows.length > 0 || note)
          ? {
              word: `${word.from}:${word.query}`,
              items: rows.map((row) => ({
                id: typedName(row),
                title: typedName(row),
                hint: row.hint ?? undefined,
                detail: row.description || undefined,
              })),
              note,
              busy: !list || list.status === "asking",
              highlighted: caret?.hardware || moved ? highlighted : undefined,
              chosen: moved ? highlighted : undefined,
              keys,
            }
          : null,
      onCaret: moveCaret,
      onKey(key) {
        if (key === "escape") close();
        else if (key === "up" || key === "down") move(key === "up" ? -1 : 1);
        else return pick(highlighted);
        return null;
      },
      onPick: pick,
      onClose: close,
      onRoom: setFits,
    },
  };
}
