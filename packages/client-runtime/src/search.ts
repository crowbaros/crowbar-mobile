import type { Reply, Request, SearchCursor, SearchMatch } from "@crowbar/contracts";
import { RefusedError } from "./errors.ts";

export interface SearchState {
  /** Trimmed. Empty without a search. */
  readonly text: string;
  /** The one project it looks in, or null for all of them. */
  readonly project: string | null;
  /** `waiting`: asked once the machine is live again. */
  readonly status: "idle" | "waiting" | "searching" | "ready" | "failed" | "too_long";
  readonly pages: readonly (readonly SearchMatch[])[];
  readonly more: boolean;
  /** The host's own words for a refusal. */
  readonly problem?: string;
}

const IDLE: SearchState = { text: "", project: null, status: "idle", pages: [], more: false };
const TYPING_MS = 300;
/** The host has two places for searches of all devices, and one given up here keeps its own a while. */
const AGAIN_MS = 1000;
const MOST_REFUSALS = 3;
/** The host takes no longer text. */
const MOST_BYTES = 512;

/** Searches the text of saved messages on the host. What it finds is private, so it stays in memory. */
export class MessageSearch {
  private state = IDLE;
  private listeners = new Set<() => void>();
  /** The place to ask for, until it is answered. `null` is the first page. */
  private owed?: SearchCursor | null;
  private next: SearchCursor | null = null;
  private out?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;
  private refusals = 0;

  constructor(
    private readonly host: {
      live(): boolean;
      request(request: Request, signal: AbortSignal): Promise<Reply>;
    },
  ) {}

  getState = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** For every change of the text or project, and with `now` for the keyboard's Search key. */
  ask(input: string, now = false, project: string | null = null) {
    const text = input.trim();
    if (text === this.state.text && (!text || project === this.state.project)) {
      if (now && !this.out) this.again();
      return;
    }
    this.halt();
    this.next = null;
    this.owed = undefined;
    if (!text) return this.set(IDLE);
    if (new TextEncoder().encode(text).length > MOST_BYTES)
      return this.set({ ...IDLE, text, project, status: "too_long" });
    this.owed = null;
    this.set({ ...IDLE, text, project, status: this.host.live() ? "searching" : "waiting" });
    if (now) this.again();
    else this.timer = setTimeout(() => this.again(), TYPING_MS);
  }

  /** The next page, or once more the one that failed. */
  loadMore() {
    if (this.out || this.timer) return;
    if (this.owed === undefined) this.owed = this.next ?? undefined;
    this.again();
  }

  /** Searches for the same text anew. The old pages stay until that is answered. */
  refresh() {
    const { text, status } = this.state;
    if (!text || status === "too_long") return;
    this.halt();
    this.owed = null;
    this.again();
  }

  /** Also called on every heartbeat, so it does nothing unless a search is waiting. */
  connected() {
    if (!this.host.live()) this.drop();
    else if (this.state.status === "waiting") this.again();
  }

  disconnected() {
    this.halt();
    if (this.owed !== undefined) this.set({ ...this.state, status: "waiting", problem: undefined });
  }

  /** Forgets what was found, but not what was asked: without access, or on a host that can't search. */
  drop() {
    const { text, project, status } = this.state;
    if (!text || status === "too_long") return;
    this.halt();
    this.next = null;
    this.owed = null;
    if (status !== "waiting" || this.state.pages.length > 0)
      this.set({ ...IDLE, text, project, status: "waiting" });
  }

  private again() {
    this.refusals = 0;
    this.send();
  }

  private halt() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.out?.abort();
    this.out = undefined;
  }

  private send() {
    this.halt();
    const cursor = this.owed;
    if (cursor === undefined) return;
    if (!this.host.live()) return this.disconnected();
    const out = new AbortController();
    this.out = out;
    this.set({ ...this.state, status: "searching", problem: undefined });
    const { text, project } = this.state;
    this.host.request({ type: "search", text, project, cursor }, out.signal).then(
      (reply) => {
        if (this.out !== out) return;
        this.out = undefined;
        if (reply.type !== "search_results") return this.fail();
        const { matches, next } = reply;
        this.owed = undefined;
        this.next = next;
        const pages = cursor ? [...this.state.pages, matches] : [matches];
        this.set({ text, project, status: "ready", pages, more: next !== null });
      },
      (error: unknown) => {
        if (this.out !== out) return;
        this.out = undefined;
        if (!this.host.live()) return this.disconnected();
        if (!(error instanceof RefusedError)) return this.fail();
        if (++this.refusals > MOST_REFUSALS) return this.fail(error.message);
        this.timer = setTimeout(() => this.send(), AGAIN_MS);
      },
    );
  }

  private fail(problem?: string) {
    this.set({ ...this.state, status: "failed", problem });
  }

  private set(state: SearchState) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
