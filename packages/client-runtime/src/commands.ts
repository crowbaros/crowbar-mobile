import type { Command, Reply, Request } from "@crowbar/contracts";
import { RefusedError } from "./errors.ts";

/** Exactly one is set. The host refuses both. */
export interface CommandPlace {
  readonly thread: string | null;
  readonly instance: string | null;
}

export interface CommandList {
  readonly commands: readonly Command[];
  /** The host cut the list. */
  readonly more: boolean;
  /** `asking`: the harness has yet to answer, and another request follows. */
  readonly status: "asking" | "ready" | "failed";
  /** The host's own words for a refusal. */
  readonly problem?: string;
  /** What was listed until this failed. Only to tell whose rows went, never to offer. */
  readonly dropped?: readonly Command[];
}

interface Watch {
  readonly place: CommandPlace;
  readonly key: string;
  /** When this menu began to wait for the list it has now. */
  since: number;
  timer?: ReturnType<typeof setTimeout>;
}

const AGAIN_MS = 1000;
/** The host asks for no more than this, because asking can start a harness. */
const ASK_FOR_MS = 10_000;

const keyOf = ({ thread, instance }: CommandPlace) => JSON.stringify([thread, instance]);

/** What harnesses offer in the composer. Asks only while a menu is open, and keeps nothing on disk. */
export class CommandCatalog {
  private lists = new Map<string, CommandList>();
  /** The newest request for each list. An answer to any other is out of date. */
  private newest = new Map<string, object>();
  private watches = new Set<Watch>();
  private listeners = new Set<() => void>();

  constructor(
    private readonly host: { live(): boolean; request(request: Request): Promise<Reply> },
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get(place: CommandPlace): CommandList | undefined {
    return this.lists.get(keyOf(place));
  }

  /** Asks now, and again while the harness has not answered. Call the result when the menu closes. */
  watch(place: CommandPlace) {
    const watch: Watch = { place, key: keyOf(place), since: Date.now() };
    this.watches.add(watch);
    // An earlier failure, or nothing at all, would pass for the answer to this.
    if (this.lists.get(watch.key)?.commands.length === 0) {
      this.lists.delete(watch.key);
      this.tell();
    }
    this.ask(watch);
    return () => {
      clearTimeout(watch.timer);
      this.watches.delete(watch);
    };
  }

  /**
   * Drops one thread's list, or all, with any answer still on its way. What comes next is another
   * harness's or another host's, which may still have to start, so an open menu waits for it anew.
   */
  forget(thread?: string) {
    const only = thread === undefined ? undefined : keyOf({ thread, instance: null });
    for (const watch of this.watches) {
      if (only !== undefined && watch.key !== only) continue;
      clearTimeout(watch.timer);
      watch.since = Date.now();
    }
    if (only === undefined) {
      this.newest.clear();
      this.lists.clear();
    } else {
      this.newest.delete(only);
      this.lists.delete(only);
    }
    this.tell();
  }

  /** Asks for every open menu, or those of one thread. False when there is none. */
  askAgain(thread?: string) {
    let any = false;
    for (const watch of this.watches) {
      if (thread !== undefined && watch.place.thread !== thread) continue;
      any = true;
      this.ask(watch);
    }
    return any;
  }

  /** For a connection that is live again, or a new snapshot. Nobody knows what happened before it. */
  startOver() {
    this.forget();
    this.askAgain();
  }

  /** An open menu keeps its list until the new one is here. */
  changed(thread: string) {
    if (!this.askAgain(thread)) this.forget(thread);
  }

  private ask(watch: Watch) {
    clearTimeout(watch.timer);
    if (!this.host.live()) return;
    const { place, key } = watch;
    const request = {};
    const current = () => this.newest.get(key) === request;
    this.newest.set(key, request);
    this.host
      .request({ type: "commands", ...place })
      .then((reply) => {
        if (reply.type !== "commands") throw new Error("Unexpected reply.");
        if (!current()) return;
        const { commands, more, known } = reply;
        const again =
          !known && this.watches.has(watch) && Date.now() + AGAIN_MS <= watch.since + ASK_FOR_MS;
        if (again) watch.timer = setTimeout(() => this.ask(watch), AGAIN_MS);
        this.set(key, { commands, more, status: again ? "asking" : "ready" });
      })
      .catch((error: unknown) => {
        if (!current()) return;
        // Nobody knows whether an earlier list still holds, so it doesn't stay up as if it did.
        const problem = error instanceof RefusedError ? error.message : undefined;
        const before = this.lists.get(key);
        const dropped = before?.status === "failed" ? before.dropped : before?.commands;
        this.set(key, { commands: [], more: false, status: "failed", problem, dropped });
      });
  }

  private set(key: string, list: CommandList) {
    this.lists.set(key, list);
    this.tell();
  }

  private tell() {
    for (const listener of this.listeners) listener();
  }
}
