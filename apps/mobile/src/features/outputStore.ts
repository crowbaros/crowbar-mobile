import type { MachineClient } from "@crowbar/client-runtime";
import type { ChangedFile, TextSource } from "@crowbar/contracts";
import { readOutput, sourceKey, type TurnText } from "./content";

export type OutputItem = {
  readonly thread: string;
  readonly turn: string;
  readonly source: TextSource | "changes";
};

/** What the turn record says about an item, and nothing about the rest of the turn. */
export type OutputRevision = readonly (string | number | boolean | null)[];

/** The one revision of a text, so everything that reads it shares the same copy. */
export function textRevision({ state, cut, text }: TurnText): OutputRevision {
  return [state, cut, text];
}

/** What the record and the host said when something was asked for. */
type Version = { readonly revision: OutputRevision; readonly epoch: string | undefined };

export type OutputCopy = {
  readonly text: string;
  readonly files: readonly ChangedFile[] | null;
  /** Where the next page starts, or null once everything is loaded. */
  readonly next: number | null;
  /** Too long to keep reading here. More remains, but only the desktop shows it. */
  readonly full: boolean;
  /** Where the last loaded page that held text starts, for the host and in `text`. */
  readonly last: { readonly offset: number; readonly at: number };
  readonly version: Version;
};

export type OutputState = {
  readonly status: "idle" | "loading" | "failed";
  readonly copy: OutputCopy | null;
};

type Entry = {
  readonly item: OutputItem;
  revision: OutputRevision;
  state: OutputState;
  reading: { readonly connection: number; done: Promise<void> } | null;
  /** What the host refused to read. Only the reader, or a new version, asks again. */
  refused: Version | null;
  /** The next page was asked for and has not come, so it is read again after a reconnect. */
  pageDue: boolean;
};

export const NOTHING: OutputState = { status: "idle", copy: null };

export function outputKey({ thread, turn, source }: OutputItem) {
  return JSON.stringify([thread, turn, source === "changes" ? source : sourceKey(source)]);
}

function sameRevision(a: OutputRevision, b: OutputRevision) {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

function sameVersion(a: Version, b: Version) {
  return a.epoch === b.epoch && sameRevision(a.revision, b.revision);
}

/** The one test of whether a copy still stands: it was read under what the record and host say now. */
export function isCurrent(copy: OutputCopy, version: Version) {
  return sameVersion(copy.version, version);
}

/** An older copy stands in for the start the record carries only while it goes on from that start. */
export function standsFor(copy: OutputCopy, start: string, current: boolean) {
  return current || copy.text.startsWith(start);
}

/** Hermes stores text as one or two bytes a character. Counting two never undercounts. */
function bytes({ copy }: OutputState) {
  if (!copy) return 0;
  return 2 * (copy.files ?? []).reduce((total, file) => total + file.path.length, copy.text.length);
}

/**
 * Everything read from one machine for transcript rows and the Inspector, with one loader per item
 * so neither side repeats the other's requests. Private, so it lives in memory only.
 */
export function createOutputStore(
  machine: Pick<MachineClient, "request" | "getState">,
  { maxEntries = 48, maxBytes = 24_000_000, maxItemBytes = 8_000_000 } = {},
) {
  const entries = new Map<string, Entry>();
  const watchers = new Map<string, Set<() => void>>();

  function publish(key: string, entry: Entry, change: Partial<OutputState>) {
    entry.state = { ...entry.state, ...change };
    for (const watcher of watchers.get(key) ?? []) watcher();
  }

  function trim() {
    let total = 0;
    for (const { state } of entries.values()) total += bytes(state);
    for (const [key, { state, reading }] of entries) {
      if (entries.size <= maxEntries && total <= maxBytes) return;
      if (watchers.has(key) || reading) continue;
      entries.delete(key);
      total -= bytes(state);
    }
  }

  function markRecent(key: string, entry: Entry) {
    entries.delete(key);
    entries.set(key, entry);
  }

  function versionNow({ revision }: Entry): Version {
    return { revision, epoch: machine.getState().cursor?.epoch };
  }

  /**
   * Reads one page, and goes on while the reader has been shown more of the same text than that, so
   * their place is still there when this replaces it.
   */
  async function fetchPages(
    { thread, turn, source }: OutputItem,
    from: OutputCopy["last"],
    copy: OutputCopy | null,
    wanted: () => boolean,
  ) {
    let last = from.offset > 0 && copy ? copy.last : from;
    if (source === "changes") {
      const reply = await machine.request({ type: "turn_changes", thread, turn });
      if (reply.type !== "turn_changes") throw new Error("Unexpected reply.");
      return { text: "", files: reply.files, next: null, last };
    }
    const shown = copy?.text ?? "";
    let text = shown.slice(0, from.at);
    let next: number | null = from.offset;
    do {
      const start = { offset: next, at: text.length };
      const page = await readOutput({ text, next_offset: next }, async (offset) => {
        const reply = await machine.request({ type: "read_text", thread, turn, source, offset });
        if (reply.type !== "text") throw new Error("Unexpected reply.");
        return reply;
      });
      if (page.text.length > start.at) last = start;
      text = page.text;
      next = page.next_offset;
    } while (next !== null && text.length < shown.length && shown.startsWith(text) && wanted());
    return { text, files: null, next, last };
  }

  /**
   * Reads the first page, the next, or the last loaded one again. That last one shows after a host
   * restart whether the copy still ends the same and what has followed it since. The pages before it
   * need no check, because the host cuts a text only once nothing in its turn can change.
   */
  function read(key: string, entry: Entry, page: "first" | "next" | "last"): Promise<void> {
    const { copy } = entry.state;
    const asked = versionNow(entry);
    const from =
      !copy || page === "first"
        ? { offset: 0, at: 0 }
        : page === "last"
          ? copy.last
          : { offset: copy.next ?? 0, at: copy.text.length };
    const reading = { connection: machine.getState().liveGeneration, done: Promise.resolve() };
    const wanted = () => entry.reading === reading && sameVersion(asked, versionNow(entry));
    entry.reading = reading;
    entry.refused = null;
    entry.pageDue ||= page === "next";
    reading.done = fetchPages(entry.item, from, copy, wanted)
      .then(
        ({ text, files, next, last }) => {
          if (entry.reading !== reading) return;
          entry.reading = null;
          const moved = !sameVersion(asked, versionNow(entry));
          // Only a first page can stand by itself. Another may not fit the pages before it. One that
          // is old already is better than nothing, but not than what the reader has.
          const fits = moved ? !copy : page === "first" || text.startsWith(copy?.text ?? "");
          if (!fits && !moved) return read(key, entry, "first");
          if (fits) {
            if (page !== "last") entry.pageDue = false;
            const full = next !== null && 2 * text.length >= maxItemBytes;
            const loaded = { text, files, next, full, last, version: asked };
            publish(key, entry, { status: "idle", copy: loaded });
          } else publish(key, entry, { status: "idle" });
          return readMissing(key, entry);
        },
        () => {
          if (entry.reading !== reading) return;
          entry.reading = null;
          const { sync, liveGeneration } = machine.getState();
          const heard = sync === "live" && liveGeneration === reading.connection;
          if (heard && sameVersion(asked, versionNow(entry))) {
            entry.refused = asked;
            entry.pageDue = false;
            return publish(key, entry, { status: "failed" });
          }
          publish(key, entry, { status: "idle" });
          return readMissing(key, entry);
        },
      )
      .finally(trim);
    publish(key, entry, { status: "loading" });
    return reading.done;
  }

  /** Reads what a current copy still needs, without being asked by the reader. */
  function readMissing(key: string, entry: Entry): Promise<void> | undefined {
    if (machine.getState().sync !== "live") return;
    const { copy, status } = entry.state;
    const version = versionNow(entry);
    if (!copy) return read(key, entry, "first");
    if (!isCurrent(copy, version)) {
      const onlyRestarted = sameRevision(copy.version.revision, version.revision);
      return read(key, entry, onlyRestarted && copy.last.offset > 0 ? "last" : "first");
    }
    if (entry.pageDue && copy.next !== null && !copy.full) return read(key, entry, "next");
    if (status === "failed") publish(key, entry, { status: "idle" });
  }

  function underWay({ reading }: Entry) {
    return reading?.connection === machine.getState().liveGeneration ? reading.done : undefined;
  }

  function entryFor(key: string, item: OutputItem, revision: OutputRevision) {
    const entry: Entry = entries.get(key) ?? {
      item,
      revision,
      state: NOTHING,
      reading: null,
      refused: null,
      pageDue: false,
    };
    entry.revision = revision;
    markRecent(key, entry);
    return entry;
  }

  return {
    get: (key: string) => entries.get(key)?.state ?? NOTHING,

    subscribe(key: string, watcher: () => void) {
      const watching = watchers.get(key) ?? new Set();
      watchers.set(key, watching.add(watcher));
      return () => {
        watching.delete(watcher);
        if (watching.size > 0 || watchers.get(key) !== watching) return;
        watchers.delete(key);
        const entry = entries.get(key);
        if (entry) markRecent(key, entry);
        trim();
      };
    },

    /**
     * Holds a text the record still carries whole. The host may cut it once its turn ends, and then
     * this stands in until as much of it has been read.
     */
    keep(item: OutputItem, revision: OutputRevision, text: string) {
      if (machine.getState().transport === "revoked") return;
      const key = outputKey(item);
      const entry = entryFor(key, item, revision);
      entry.reading = null;
      entry.refused = null;
      entry.pageDue = false;
      const version = versionNow(entry);
      const last = { offset: 0, at: 0 };
      const copy = { text, files: null, next: null, full: false, last, version };
      publish(key, entry, { status: "idle", copy });
      trim();
    },

    /** Makes sure an item is read as its record stands now. Does nothing while that is so. */
    async ensure(item: OutputItem, revision: OutputRevision) {
      const key = outputKey(item);
      const entry = entryFor(key, item, revision);
      const reading = underWay(entry);
      if (reading) return reading;
      if (entry.refused && sameVersion(entry.refused, versionNow(entry))) return;
      return readMissing(key, entry);
    },

    /** Reads whatever comes next: the following page, or the start again after a failed read. */
    async more(item: OutputItem) {
      const key = outputKey(item);
      const entry = entries.get(key);
      if (!entry) return;
      const reading = underWay(entry);
      if (reading) return reading;
      const { copy } = entry.state;
      if (!copy || !isCurrent(copy, versionNow(entry))) return read(key, entry, "first");
      if (copy.next !== null && !copy.full) return read(key, entry, "next");
    },

    /**
     * Every page of a text as its record stands now, or undefined if any of it is out of reach or it
     * is no longer `wanted`. What was refused before is asked for once more.
     */
    async whole(item: OutputItem, record: TurnText, wanted: () => boolean) {
      const key = outputKey(item);
      const revision = textRevision(record);
      const reachable = () => wanted() && machine.getState().sync === "live";
      // Watched, so the pages already read are not dropped to make room for the next.
      const leave = this.subscribe(key, () => {});
      try {
        const refused = entries.get(key)?.refused;
        await this.ensure(item, revision);
        const stillRefused = refused && entries.get(key)?.refused === refused;
        if (stillRefused && reachable()) await this.more(item);
        for (;;) {
          const { copy, status } = this.get(key);
          const entry = entries.get(key);
          if (!copy || !entry || status !== "idle" || copy.full) return undefined;
          if (!isCurrent(copy, { ...versionNow(entry), revision })) return undefined;
          if (copy.next === null) return copy.text;
          if (!reachable()) return undefined;
          await this.more(item);
          if (this.get(key).copy === copy) return undefined;
        }
      } finally {
        leave();
      }
    },

    clear() {
      const dropped = Array.from(entries);
      entries.clear();
      for (const [key, entry] of dropped) {
        entry.reading = null;
        publish(key, entry, NOTHING);
      }
    },
  };
}
