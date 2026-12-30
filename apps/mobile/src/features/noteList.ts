import type { ProjectNote } from "@crowbar/contracts";
import { mayOpenLink } from "./links";
import { noteKinds, otherNotes } from "./stateLabels";

export type NoteSource =
  | {
      readonly type: "message";
      readonly thread: string;
      readonly turn: string;
      readonly name: string;
    }
  | { readonly type: "web"; readonly url: string }
  | { readonly type: "file"; readonly path: string };

const MESSAGE = /^crowbar-thread:\/\/([^#/?]+)#turn-(\d+)(-reply|-steer-\d+)?$/;

export function noteSource(source: string): NoteSource {
  const [, thread, turn, part] = MESSAGE.exec(source) ?? [];
  if (thread && turn)
    return {
      type: "message",
      thread,
      turn,
      name: `${part === "-reply" ? "Reply" : "Message"} ${turn}`,
    };
  return mayOpenLink(source) ? { type: "web", url: source } : { type: "file", path: source };
}

const folded = (text: string) => text.normalize("NFKC").toLowerCase();

/** Lever's own rule: every word, in any order, in the text or in a source that is no message. */
export function findNotes(notes: readonly ProjectNote[], query: string) {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (!words.length) return notes;
  return notes.filter(({ text, source }) => {
    const place = source && noteSource(source).type !== "message" ? source : "";
    const searched = [folded(text), folded(place)];
    return words.every((word) => searched.some((part) => part.includes(word)));
  });
}

/** In the desktop's order of kinds, and in the host's order within each. */
export function noteSections(notes: readonly ProjectNote[]) {
  const known = Object.keys(noteKinds);
  const sections = Object.entries(noteKinds).map(([kind, title]) => ({
    title,
    notes: notes.filter((note) => note.kind === kind),
  }));
  const others = notes.filter(({ kind }) => !known.includes(kind));
  return [...sections, { title: otherNotes, notes: others }].filter(
    (section) => section.notes.length,
  );
}

/** Of one kind, so that the kinds after it are not far away. */
export const MOST_NOTES = 20;

export const NOTE_LINES = 8;

/** Long enough that shortening it always hides something. */
export const isLongNote = (text: string) =>
  text.length > 480 || text.split("\n").length > NOTE_LINES;
