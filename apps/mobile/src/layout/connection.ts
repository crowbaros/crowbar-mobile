import { UnsupportedVersion, type MachineClient } from "@crowbar/client-runtime";

type ConnectionKind = "connecting" | "syncing" | "live" | "read-only" | Problem;
type Problem = "offline" | "revoked" | "unsupported";
type Source = Pick<MachineClient, "getState" | "subscribe" | "reconnect" | "retryAuthentication">;

type ConnectionCopy = {
  readonly tone: "live" | "muted" | "warn" | "danger";
  readonly status?: string;
  readonly spoken: string;
  readonly detail: string;
  readonly action?: "Reconnect" | "Retry";
};

const BLIP_MS = 800;
// The first automatic retry starts within a second of a drop, so give it time to finish.
const DROP_MS = 1300;

const copy: Record<ConnectionKind, ConnectionCopy> = {
  live: { tone: "live", spoken: "Live", detail: "Connected." },
  "read-only": {
    tone: "muted",
    status: "Read only",
    spoken: "Read only",
    detail: "Connected. This device can read threads but not change them.",
  },
  connecting: {
    tone: "muted",
    status: "Connecting…",
    spoken: "Connecting",
    detail: "Connecting. Showing saved threads.",
  },
  syncing: {
    tone: "muted",
    status: "Syncing…",
    spoken: "Syncing",
    detail: "Connected. Getting the latest threads.",
  },
  offline: {
    tone: "warn",
    status: "Offline",
    spoken: "Offline",
    detail: "Machine offline or asleep. Showing saved threads.",
    action: "Reconnect",
  },
  revoked: {
    tone: "danger",
    status: "Not authenticated",
    spoken: "Not authenticated",
    detail:
      "Could not authenticate. Check the clocks on both devices and retry. If access was revoked, pair again in Settings.",
    action: "Retry",
  },
  unsupported: {
    tone: "danger",
    status: "Update needed",
    spoken: "Update needed",
    detail: UnsupportedVersion.guidance,
    action: "Retry",
  },
};

export function connectionCopy(kind: ConnectionKind | null): ConnectionCopy {
  return kind ? copy[kind] : { ...copy.connecting, status: undefined };
}

function connectionKind(source: Source): ConnectionKind {
  const { transport, sync, registration } = source.getState();
  if (transport !== "online") return transport;
  if (sync !== "live") return "syncing";
  return registration.scopes.includes("lever:operate") ? "live" : "read-only";
}

function passing(kind: ConnectionKind | null) {
  return kind === "connecting" || kind === "syncing";
}

/** The connection worth showing: `null` until the first attempt settles or outlasts a blip. */
export class SettledConnection {
  private shown: ConnectionKind | null = null;
  private announced?: ConnectionKind | null;
  private blip?: ReturnType<typeof setTimeout>;
  private dropped = false;
  private idle?: ReturnType<typeof setTimeout>;
  private listeners = new Set<() => void>();
  private release?: () => void;

  constructor(
    private readonly source: Source,
    private readonly announce: (message: string) => void,
  ) {}

  getState = () => this.shown;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    clearTimeout(this.idle);
    if (!this.release) {
      this.release = this.source.subscribe(() => this.settle());
      this.settle();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size) return;
      this.release?.();
      this.release = undefined;
      this.clear();
      // The title can move between bars, so forget what was shown only once it stays gone.
      this.idle = setTimeout(() => {
        this.shown = null;
        this.announced = undefined;
      }, BLIP_MS);
    };
  };

  recover() {
    const kind = connectionKind(this.source);
    if (kind === "offline" || kind === "connecting") this.source.reconnect();
    else if (kind === "revoked" || kind === "unsupported") this.source.retryAuthentication();
    this.announced = null;
    this.show();
  }

  private settle() {
    const kind = connectionKind(this.source);
    // Automatic retries to a sleeping machine can hang, so Offline and its Reconnect stay up.
    if (kind === "connecting" && this.shown === "offline") this.clear();
    else if (passing(this.shown) || kind === this.shown) this.show();
    else if (kind === "offline" && !this.dropped) {
      // A drop gets its own grace, even when a slow sync has used some up.
      this.clear();
      this.dropped = true;
      this.wait(this.shown === null ? BLIP_MS : DROP_MS);
    } else if (passing(kind) || kind === "offline") this.wait(BLIP_MS);
    else this.show();
  }

  private wait(delay: number) {
    this.blip ??= setTimeout(() => this.show(), delay);
  }

  private clear() {
    clearTimeout(this.blip);
    this.blip = undefined;
    this.dropped = false;
  }

  private show() {
    this.clear();
    const kind = connectionKind(this.source);
    if (kind !== this.shown) {
      this.shown = kind;
      for (const listener of this.listeners) listener();
    }
    if (passing(kind)) return;
    if (kind === this.announced) return;
    const { action, spoken } = copy[kind];
    if (action || this.announced !== undefined) {
      this.announce(`${this.source.getState().registration.name}, ${spoken}`);
    }
    this.announced = kind;
  }
}
