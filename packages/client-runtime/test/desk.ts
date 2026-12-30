import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { Thread, type Project, type Reply, type Request } from "@crowbar/contracts";
import lever from "../../contracts/fixtures/v1/lever.json" with { type: "json" };
import { AuthError, Cache, Client, RevokedError, type Registration } from "../src/index.ts";
import { sampleFiles } from "./files.ts";

const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate"],
  features: ["history", "projects"],
};
const listed = Thread.parse(lever.replies.find((r) => r.type === "threads")!.threads![0]);

type Pending = { readonly request: Request; readonly settle: (reply: Reply | Error) => void };

/** Mulberry32, so that a seed in a failure message brings the same run back. */
export function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let n = Math.imul(state ^ (state >>> 15), 1 | state);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) % below;
  };
}

/** A real client on a host whose list the test changes, and whose answers come when it says so. */
export async function desk(t: TestContext, ids: readonly string[]) {
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  cache.register(registration);
  const threads = new Map(ids.map((id) => [id, entry(id)]));
  let projects: readonly Project[] = [];
  let pending: Pending[] = [];
  let sequence = 0;
  let revoked = false;
  let restarts = 0;
  /** Nothing comes through the socket any more, and nobody has noticed yet. */
  let silent = false;
  let socket: {
    onopen?: () => void;
    onclose?: () => void;
    onmessage?: (message: { data: string }) => void;
    send: () => void;
    close: () => void;
  };

  type Shown = {
    readonly closing?: boolean;
    readonly working?: boolean;
    readonly project?: string;
  };
  function entry(
    id: string,
    { closing = false, working = false, project = undefined }: Shown = {},
  ): Thread {
    const history = { turns: 3, closing, fork_of: null };
    return { ...listed, id, title: id, working, history, ...(project && { project }) };
  }
  const cursor = () => ({
    epoch: restarts.toString(16).padStart(32, "b"),
    sequence: String(sequence),
  });
  const receive = (frame: object) => {
    if (!silent) socket.onmessage?.({ data: JSON.stringify(frame) });
  };
  function resync() {
    const snapshot = { projects, threads: [...threads.values()], turns: [] };
    receive({ type: "resync", cursor: cursor(), snapshot });
  }
  const auth = {
    pair: async () => registration,
    forget: async () => {},
    renew: async (item: Registration) => {
      if (revoked) throw new RevokedError();
      return item;
    },
    request: (_: Registration, request: Request) =>
      request.type === "projects"
        ? Promise.resolve<Reply>({ type: "projects", cursor: cursor(), projects: [...projects] })
        : new Promise<Reply>((resolve, reject) => {
            const item: Pending = {
              request,
              settle(reply) {
                pending = pending.filter((other) => other !== item);
                if (reply instanceof Error) reject(reply);
                else resolve(reply);
              },
            };
            pending.push(item);
          }),
    socket: async () => {
      socket = {
        // Always afresh, as from a host that no longer has what this client missed.
        send: resync,
        close() {},
      };
      return socket as unknown as WebSocket;
    },
  };
  const machine = new Client(cache, auth, sampleFiles()).machine(registration.id);
  t.after(() => {
    machine.stop();
    db.close();
  });

  async function connect() {
    silent = false;
    machine.start();
    machine.reconnect();
    await flush();
    socket.onopen?.();
    await flush();
  }
  function send(event: object) {
    sequence++;
    receive({ type: "event", cursor: cursor(), event });
  }
  const publish = (changed: Thread[], removed: string[]) =>
    send({ type: "threads", threads: changed, removed });
  await connect();
  return {
    machine,
    cache,
    id: registration.id,
    connect,
    pending: () => pending,
    lost: () => new AuthError(0),
    drop: () => socket.onclose?.(),
    async revoke() {
      revoked = true;
      socket.onclose?.();
      machine.reconnect();
      await flush();
    },
    projects: () => projects,
    /** The change is made, and only the event of it is still on its way. */
    setProjects(next: readonly Project[]) {
      projects = next;
    },
    listProjects(next: readonly Project[]) {
      projects = next;
      send({ type: "projects", projects });
    },
    goSilent() {
      silent = true;
    },
    /** Lever starts anew, while the socket stays open. */
    restart() {
      restarts++;
      sequence = 0;
      resync();
    },
    restarts: () => restarts,
    list(id: string, shown?: Shown) {
      threads.set(id, entry(id, shown));
      publish([threads.get(id)!], []);
    },
    remove(id: string) {
      if (threads.delete(id)) publish([], [id]);
    },
  };
}
