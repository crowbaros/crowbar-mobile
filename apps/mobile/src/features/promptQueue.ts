import type { DesktopWait, Prompt, Question, Snapshot, Thread } from "@crowbar/contracts";
import type { MachineState } from "@crowbar/client-runtime";
import { accessEnded } from "./promptAccess";
import { desktopWaits } from "./stateLabels";

export type Waiting =
  | { readonly key: string; readonly type: "prompt"; readonly prompt: Prompt }
  | { readonly key: string; readonly type: "desktop"; readonly wait: DesktopWait };

/** Everything a thread waits for. What can be answered here comes before what cannot. */
export function waitingFor(
  { id, pending, desktop_waiting: waits }: Pick<Thread, "id" | "pending" | "desktop_waiting">,
  epoch: string | undefined,
): Waiting[] {
  const key = (type: Waiting["type"], name: string) => JSON.stringify([epoch, id, type, name]);
  return [
    ...pending.map((prompt) => ({
      key: key("prompt", prompt.id),
      type: "prompt" as const,
      prompt,
    })),
    ...waits.map((wait) => ({ key: key("desktop", wait), type: "desktop" as const, wait })),
  ];
}

/** What waits, in the words of a card's header. */
export function waitingKind(item: Waiting) {
  if (item.type === "desktop") return "Waiting on desktop";
  const { prompt } = item;
  if (prompt.type === "permission") return "Permission";
  if (prompt.type === "secret") return "Private request";
  return prompt.questions.length === 1 ? "Question" : `${prompt.questions.length} questions`;
}

function subject(item: Waiting) {
  if (item.type === "desktop") return desktopWaits[item.wait];
  const { prompt } = item;
  if (prompt.type === "permission") return prompt.title;
  if (prompt.type === "secret") return prompt.reason;
  return prompt.questions.length === 1 ? prompt.questions[0]!.prompt : "";
}

/** One line for the collapsed chip, and for VoiceOver when it arrives. */
export function waitingSummary(item: Waiting) {
  const about = subject(item).trim().split("\n", 1)[0];
  return about ? `${waitingKind(item)}: ${about}` : waitingKind(item);
}

/**
 * Closing the card puts away what waited then. The chip stays until all of that is gone, and counts
 * what came since, so that a later request never opens over what is being read.
 */
export function queueView(
  items: readonly Waiting[],
  closed: ReadonlySet<string>,
  shown: string | undefined,
) {
  const collapsed = items.some(({ key }) => closed.has(key));
  const at = Math.max(
    0,
    items.findIndex(({ key }) => key === shown),
  );
  return {
    collapsed,
    at,
    current: items[at],
    arrived: collapsed ? items.filter(({ key }) => !closed.has(key)) : [],
  };
}

export type QuestionDraft = {
  readonly selected: readonly string[];
  /** The person writes an answer of their own. */
  readonly other: boolean;
  readonly text: string;
};
export type PromptDraft = ReadonlyMap<string, QuestionDraft>;

const NO_ANSWER: QuestionDraft = { selected: [], other: false, text: "" };
const NO_DRAFT: PromptDraft = new Map();

export function questionDraft(draft: PromptDraft, { id, options }: Question): QuestionDraft {
  const own = draft.get(id) ?? NO_ANSWER;
  return options.length === 0 ? { ...own, other: true } : own;
}

export function pickOption(draft: QuestionDraft, label: string, multi: boolean): QuestionDraft {
  if (!multi) return { ...draft, selected: [label], other: false };
  const { selected } = draft;
  return {
    ...draft,
    selected: selected.includes(label)
      ? selected.filter((item) => item !== label)
      : [...selected, label],
  };
}

/** Keeps the text when it is put away, in case the person comes back to it. */
export function pickOther(draft: QuestionDraft, multi: boolean): QuestionDraft {
  return multi ? { ...draft, other: !draft.other } : { ...draft, selected: [], other: true };
}

/** An answer for every question, empty where there is none yet. Harnesses take any text. */
export function questionResponses(questions: readonly Question[], draft: PromptDraft) {
  return Object.fromEntries(
    questions.map((question) => {
      const { selected, other, text } = questionDraft(draft, question);
      const own = other ? text.trim() : "";
      // An answer of one's own that is still empty is not finished.
      return [question.id, other && !own ? "" : [...selected, own].filter(Boolean).join(", ")];
    }),
  );
}

type Source = {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getState: () => {
    readonly transport: MachineState["transport"];
    readonly cursor: { readonly epoch: string } | null;
    readonly snapshot: Pick<Snapshot, "threads">;
  };
};

/**
 * Answers in progress, and which requests are put away. They outlive the card, so that leaving the
 * thread loses nothing, and go when their request goes. Private values never come here.
 */
export function createPromptDrafts(source: Source) {
  const drafts = new Map<string, PromptDraft>();
  let closed: ReadonlySet<string> = new Set();
  let threads = source.getState().snapshot.threads;
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());

  source.subscribe(() => {
    const { cursor, snapshot, transport } = source.getState();
    const ended = accessEnded(transport);
    if (!ended && snapshot.threads === threads) return;
    threads = snapshot.threads;
    if (drafts.size === 0 && closed.size === 0) return;
    const waiting = new Set(
      ended
        ? []
        : threads.flatMap((thread) => waitingFor(thread, cursor?.epoch).map(({ key }) => key)),
    );
    const gone = [...drafts.keys(), ...closed].filter((key) => !waiting.has(key));
    if (gone.length === 0) return;
    for (const key of gone) drafts.delete(key);
    closed = new Set([...closed].filter((key) => waiting.has(key)));
    changed();
  });

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    progress: (key: string) => drafts.get(key) ?? NO_DRAFT,
    answer(key: string, question: string, next: QuestionDraft) {
      drafts.set(key, new Map(drafts.get(key)).set(question, next));
      changed();
    },
    closed: () => closed,
    close(items: readonly Waiting[]) {
      closed = new Set([...closed, ...items.map(({ key }) => key)]);
      changed();
    },
    open(items: readonly Waiting[]) {
      const opened = new Set(items.map(({ key }) => key));
      closed = new Set([...closed].filter((key) => !opened.has(key)));
      changed();
    },
  };
}
