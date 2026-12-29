import type { MachineClient } from "@crowbar/client-runtime";
import type { ChangedFile, TextSource } from "@crowbar/contracts";
import { readOutput, sourceKey } from "./content";

export type OutputItem = {
  readonly thread: string;
  readonly turn: string;
  readonly source: TextSource | "changes";
};

/** What the turn record said about an item when it was read. A different answer makes it stale. */
export type OutputRevision = readonly (string | number | boolean | null)[];

export type OutputState = {
  readonly status: "idle" | "loading" | "ready" | "failed";
  readonly text: string;
  readonly files: readonly ChangedFile[] | null;
  /** Where the next page starts, or null once everything is loaded. */
  readonly next: number | null;
  /** The item changed after this was read, and the newer copy has not arrived. */
  readonly outdated: boolean;
  /** Too long to keep reading here. More remains, but only the desktop shows it. */
  readonly full: boolean;
};

type Entry = {
  readonly item: OutputItem;
  state: OutputState;
  revision: OutputRevision;
  epoch: string | undefined;
  generation: number;
  reading: Promise<void> | null;
};

const NOTHING: OutputState = {
  status: "idle",
  text: "",
  files: null,
  next: 0,
  outdated: false,
  full: false,
};

export function outputKey({ thread, turn, source }: OutputItem) {
  return JSON.stringify([thread, turn, source === "changes" ? source : sourceKey(source)]);
}

function sameRevision(a: OutputRevision, b: OutputRevision) {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

function hasContent({ text, files }: OutputState) {
  return text !== "" || files !== null;
}

/** Hermes stores text as one or two bytes a character. Counting two never undercounts. */
function bytes({ text, files }: OutputState) {
  return 2 * (files ?? []).reduce((total, file) => total + file.path.length, text.length);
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

  async function fetchPage({ thread, turn, source }: OutputItem, from: OutputState) {
    if (source === "changes") {
      const reply = await machine.request({ type: "turn_changes", thread, turn });
      if (reply.type !== "turn_changes") throw new Error("Unexpected reply.");
      return { files: reply.files, next: null };
    }
    const page = await readOutput({ text: from.text, next_offset: from.next }, async (offset) => {
      const reply = await machine.request({ type: "read_text", thread, turn, source, offset });
      if (reply.type !== "text") throw new Error("Unexpected reply.");
      return reply;
    });
    return { text: page.text, next: page.next_offset };
  }

  function read(key: string, entry: Entry, restart: boolean): Promise<void> {
    const generation = ++entry.generation;
    const { revision } = entry;
    const kept = hasContent(entry.state);
    const from = restart ? NOTHING : entry.state;
    entry.epoch = machine.getState().cursor?.epoch;
    const reading = fetchPage(entry.item, from)
      .then(
        (page) => {
          if (generation !== entry.generation) return;
          entry.reading = null;
          const changed = !sameRevision(revision, entry.revision);
          const full = page.next !== null && 2 * page.text.length >= maxItemBytes;
          publish(key, entry, { ...page, status: "ready", outdated: changed, full });
          if (changed) return read(key, entry, true);
        },
        () => {
          if (generation !== entry.generation) return;
          entry.reading = null;
          // A dropped connection is not this item's failure: it is read again once live.
          const settled = kept ? "ready" : "idle";
          publish(key, entry, {
            status: machine.getState().sync === "live" ? "failed" : settled,
          });
        },
      )
      .finally(trim);
    entry.reading = reading;
    publish(key, entry, { status: "loading", outdated: restart && kept });
    return reading;
  }

  function touch(key: string, item: OutputItem, revision: OutputRevision) {
    const known = entries.get(key);
    const entry = known ?? {
      item,
      state: NOTHING,
      revision,
      epoch: undefined,
      generation: 0,
      reading: null,
    };
    entries.delete(key);
    entries.set(key, entry);
    return entry;
  }

  return {
    get: (key: string) => entries.get(key)?.state ?? NOTHING,

    subscribe(key: string, watcher: () => void) {
      const watching = watchers.get(key) ?? new Set();
      watchers.set(key, watching.add(watcher));
      return () => {
        watching.delete(watcher);
        if (watching.size === 0 && watchers.get(key) === watching) watchers.delete(key);
      };
    },

    /** Reads the start of an item unless a copy that is still current is loaded or on its way. */
    async ensure(item: OutputItem, revision: OutputRevision) {
      const key = outputKey(item);
      const entry = touch(key, item, revision);
      const current =
        sameRevision(entry.revision, revision) &&
        (entry.epoch === undefined || entry.epoch === machine.getState().cursor?.epoch);
      entry.revision = revision;
      if (entry.reading) return entry.reading;
      const { status, outdated } = entry.state;
      if (!current || status === "idle" || (status === "ready" && outdated))
        return read(key, entry, true);
    },

    /** Reads whatever comes next: the following page, or the start again after a failed read. */
    async more(item: OutputItem) {
      const key = outputKey(item);
      const entry = entries.get(key);
      if (!entry) return;
      if (entry.reading) return entry.reading;
      const { next, outdated, full } = entry.state;
      if (outdated) return read(key, entry, true);
      if (next !== null && !full) return read(key, entry, false);
    },

    clear() {
      const dropped = Array.from(entries);
      entries.clear();
      for (const [key, entry] of dropped) {
        entry.generation++;
        publish(key, entry, NOTHING);
      }
    },
  };
}
