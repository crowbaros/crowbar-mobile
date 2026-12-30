import type { MessagePart, Reply, Request, SearchMatch, Thread, Turn } from "@crowbar/contracts";
import { sampleOutputs } from "./fixtures";

const PAGE = 6;
const BEFORE = 12;
const AFTER = 52;

function texts({ message, answer, rows, cut }: Turn): [MessagePart, string][] {
  const whole = (type: "message" | "answer", text: string) =>
    cut.some((source) => source.type === type) ? sampleOutputs[type]! : text;
  const steers = rows.flatMap((row) => (row.type === "steer" ? [row.text] : []));
  return [
    [{ type: "message" }, whole("message", message)],
    [{ type: "reply" }, whole("answer", answer)],
    ...steers.map((text, index): [MessagePart, string] => [{ type: "steer", index }, text]),
  ];
}

function excerpt(text: string, at: number, length: number) {
  if (text.length <= BEFORE + length + AFTER) return text.replace(/\p{Cc}/gu, " ");
  const from = Math.max(0, at - BEFORE);
  const to = Math.min(text.length, at + length + AFTER);
  const shown = text.slice(from, to).replace(/\p{Cc}/gu, " ");
  return `${from > 0 ? "…" : ""}${shown}${to < text.length ? "…" : ""}`;
}

/** As the host does it: one match for each text, the newest turn first, and none in archived threads. */
export function searchSamples(
  { threads, turns }: { readonly threads: readonly Thread[]; readonly turns: readonly Turn[] },
  { text, cursor }: Extract<Request, { type: "search" }>,
): Reply {
  const current = new Map(threads.flatMap((row) => (row.archived ? [] : [[row.id, row]])));
  const phrase = text.trim().toLowerCase();
  const found = turns
    .flatMap((turn, record) => {
      const thread = current.get(turn.thread);
      if (!thread) return [];
      return texts(turn).flatMap(([part, whole], i) => {
        const at = whole.toLowerCase().indexOf(phrase);
        if (at < 0) return [];
        const match: SearchMatch = {
          thread: thread.id,
          project: thread.project,
          turn: turn.turn,
          part,
          offset: new TextEncoder().encode(whole.slice(0, at)).length,
          excerpt: excerpt(whole, at, phrase.length),
        };
        return [{ match, place: { record: String(record), part: i } }];
      });
    })
    .sort((a, b) => Number(b.place.record) - Number(a.place.record) || a.place.part - b.place.part);
  const left = found.filter(({ place: { record, part } }) => {
    if (!cursor) return true;
    if (record === cursor.record) return part >= cursor.part;
    return Number(record) < Number(cursor.record);
  });
  return {
    type: "search_results",
    matches: left.slice(0, PAGE).map(({ match }) => match),
    next: left[PAGE]?.place ?? null,
  };
}
