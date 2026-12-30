import type { Request } from "@crowbar/contracts";
import type { MachineClient } from "./client.ts";
import { refusalOf, RefusedError } from "./errors.ts";

/** Where a thread is forked. With `before` the fork leaves that message out. */
export type ForkPoint = Omit<Extract<Request, { type: "fork" }>, "type" | "key">;

export type ForkState = {
  /** The thread that is forked. */
  readonly thread: string;
} & (
  | { readonly status: "asked" }
  /** No answer came, so it is asked for again, as soon as there is a connection. */
  | { readonly status: "again" }
  /** Still no answer. Lever may have made it, and `again` finds the same one. */
  | { readonly status: "unconfirmed" }
  | { readonly status: "refused"; readonly reason: string }
);

type Machine = Pick<
  MachineClient,
  "request" | "refresh" | "getState" | "subscribe" | "draft" | "outbox"
>;

interface Entry {
  readonly point: ForkPoint;
  /** Lever gives the same fork for the same key, so this request alone may be repeated. */
  readonly key: string;
  readonly text: string;
  /** Every thread that was listed since, because a fork can come and go before the answer does. */
  readonly listed: Set<string>;
}

const MOST_SENDS = 3;
const samePoint = (a: ForkPoint, b: ForkPoint) =>
  JSON.stringify([a.thread, a.turn, a.part, a.before]) ===
  JSON.stringify([b.thread, b.turn, b.part, b.before]);

/** Makes one fork at a time, and puts the text it was made for into its draft. */
export class Forks {
  private entry?: Entry;
  private state?: ForkState;
  /** Texts for forks that the list has yet to show. The outbox drops what an unlisted thread has. */
  private texts = new Map<string, string>();
  private leftCopies: ReadonlySet<string> = new Set();
  private listeners = new Set<() => void>();

  constructor(
    private readonly machine: Machine,
    private readonly newKey: () => string,
  ) {
    machine.subscribe(() => this.settle());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = () => this.state;

  /** Forks that work in the project's own folder, while the original works in a copy. */
  getLeftCopies = () => this.leftCopies;

  forgetLeftCopy(fork: string) {
    this.leftCopies = new Set(Array.from(this.leftCopies).filter((id) => id !== fork));
    this.publish();
  }

  /** Whoever dismisses one that is not confirmed is done with it, so the next is a new fork. */
  forget() {
    if (this.underWay()) return;
    this.entry = undefined;
    this.show(undefined);
  }

  /** Something else was asked of the thread. Asking for the same fork again still finds it. */
  hide() {
    if (!this.underWay()) this.show(undefined);
  }

  /** Gives the fork, or null when there is none or nobody knows. `text` becomes its draft. */
  async ask(point: ForkPoint, text = ""): Promise<string | null> {
    if (this.underWay()) return null;
    if (this.entry && samePoint(this.entry.point, point)) return this.send(this.entry);
    if (this.machine.getState().sync === "live")
      return this.send({ point, key: this.newKey(), text, listed: new Set() });
    this.entry = undefined;
    const reason = "Not connected. Nothing was forked.";
    this.show({ thread: point.thread, status: "refused", reason });
    return null;
  }

  async again(): Promise<string | null> {
    return this.entry && !this.underWay() ? this.send(this.entry) : null;
  }

  private underWay() {
    return this.state?.status === "asked" || this.state?.status === "again";
  }

  private async send(entry: Entry): Promise<string | null> {
    const { thread } = entry.point;
    this.entry = entry;
    this.show({ thread, status: "asked" });
    for (let sends = 0; sends < MOST_SENDS; sends++) {
      if (sends) this.show({ thread, status: "again" });
      while (this.machine.getState().sync !== "live") {
        await this.connected(entry);
        if (this.entry !== entry) return null;
      }
      try {
        const reply = await this.machine.request({ type: "fork", ...entry.point, key: entry.key });
        if (reply.type !== "forked") throw new Error("Unexpected reply.");
        if (this.entry !== entry) return null;
        if (entry.listed.has(reply.thread) && !this.lists(reply.thread))
          throw new RefusedError("The fork was deleted.");
        // What a repeated request says of the copy goes by the source as it is by then.
        if (reply.left_copy) this.leftCopies = new Set([...this.leftCopies, reply.thread]);
        if (entry.text) this.texts.set(reply.thread, entry.text);
        this.entry = undefined;
        this.settle();
        this.show(undefined);
        return reply.thread;
      } catch (error) {
        if (this.entry !== entry) return null;
        const reason = refusalOf(error);
        if (reason !== undefined) {
          this.entry = undefined;
          this.show({ thread, status: "refused", reason });
          return null;
        }
        await this.machine.refresh();
        if (this.entry !== entry) return null;
      }
    }
    this.show({ thread, status: "unconfirmed" });
    return null;
  }

  /** Settles once live, however long that takes, or once `entry` is given up. */
  private connected(entry: Entry) {
    return new Promise<void>((resolve) => {
      const settle = () => {
        if (this.entry === entry && this.machine.getState().sync !== "live") return;
        unsubscribe();
        resolve();
      };
      const unsubscribe = this.machine.subscribe(settle);
      settle();
    });
  }

  private show(state: ForkState | undefined) {
    this.state = state;
    this.publish();
  }

  private publish() {
    for (const listener of this.listeners) listener();
  }

  private lists(fork: string) {
    return this.machine.getState().snapshot.threads.some(({ id }) => id === fork);
  }

  private settle() {
    if (!this.entry && !this.texts.size) return;
    const { transport, snapshot } = this.machine.getState();
    for (const { id } of snapshot.threads) this.entry?.listed.add(id);
    if (transport === "revoked") {
      this.entry = undefined;
      this.texts.clear();
      return this.show(undefined);
    }
    for (const [fork, text] of this.texts) {
      if (!this.lists(fork)) continue;
      // First, because writing the draft brings this here again.
      this.texts.delete(fork);
      const key = "thread:" + fork;
      const { drafts } = this.machine.getState();
      if (!drafts.has(key) && this.machine.outbox.takesMore(key)) this.machine.draft(key, text);
    }
  }
}
