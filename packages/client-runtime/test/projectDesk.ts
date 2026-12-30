import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { Cursor, Event, Frame, Reply, Request } from "@crowbar/contracts";
import { Cache, Client, RevokedError, type Registration } from "../src/index.ts";
import { sampleFiles } from "./files.ts";

const registration: Registration = {
  id: "a".repeat(32),
  name: "Desk",
  origin: "https://example.org",
  scopes: ["lever:read", "lever:operate"],
  features: ["projects"],
};

export interface Pending {
  readonly request: Request;
  readonly settle: (reply: Reply | Error) => void;
}

/**
 * A real client on a host with one project. Requests wait until the test settles them, and events
 * until it delivers them, so an answer can come before what it tells of, and after.
 */
export async function projectDesk(
  t: TestContext,
  arrived: (request: Request) => void = () => {},
  /** Drafts from before this start of the app. */
  saved: Readonly<Record<string, string>> = {},
) {
  const db = new DatabaseSync(":memory:");
  const cache = new Cache({
    run: (sql, ...args) => {
      db.prepare(sql).run(...args);
    },
    all: (sql, ...args) => db.prepare(sql).all(...args),
  });
  cache.register(registration);
  for (const [key, text] of Object.entries(saved)) cache.draft(registration.id, key, text);
  let started = 1;
  let log: Event[] = [];
  let open = true;
  let revoked = false;
  let pending: Pending[] = [];
  let frames: Frame[] = [];
  let socket: { onopen?: () => void; onclose?: () => void; onmessage?: (m: object) => void } = {};

  const epoch = () => started.toString(16).padStart(32, "0");
  const cursor = (sequence = log.length): Cursor => ({
    epoch: epoch(),
    sequence: String(sequence),
  });
  const projects = () => (open ? [{ id: "p", name: "Garden" }] : []);
  const auth = {
    pair: async () => registration,
    forget: async () => {},
    async renew(item: Registration) {
      if (revoked) throw new RevokedError();
      return item;
    },
    request(_: Registration, request: Request) {
      if (request.type === "projects")
        return Promise.resolve<Reply>({ type: "projects", cursor: cursor(), projects: projects() });
      return new Promise<Reply>((resolve, reject) => {
        const item: Pending = {
          request,
          settle(reply) {
            pending = pending.filter((other) => other !== item);
            if (reply instanceof Error) reject(reply);
            else resolve(reply);
          },
        };
        pending.push(item);
        arrived(request);
      });
    },
    async socket() {
      const next: typeof socket & { send: (data: string) => void; close: () => void } = {
        send(data) {
          const { after } = JSON.parse(data) as { after?: Cursor };
          frames =
            after?.epoch === epoch()
              ? log.slice(Number(after.sequence)).map((event, i) => ({
                  type: "event",
                  cursor: cursor(Number(after.sequence) + i + 1),
                  event,
                }))
              : [
                  {
                    type: "resync",
                    cursor: cursor(),
                    snapshot: { projects: projects(), threads: [], turns: [] },
                  },
                ];
        },
        close() {},
      };
      socket = next;
      frames = [];
      setImmediate(() => next.onopen?.());
      return next as unknown as WebSocket;
    },
  };
  const machine = new Client(cache, auth, sampleFiles()).machine(registration.id);
  t.after(() => {
    machine.stop();
    db.close();
  });

  const settled = async () => {
    for (let i = 0; i < 4; i++) await flush();
  };
  const desk = {
    machine,
    cursor,
    pending: () => pending,
    settled,
    publish(event: Event) {
      log.push(event);
      frames.push({ type: "event", cursor: cursor(), event });
    },
    deliver(count = Infinity) {
      for (const frame of frames.splice(0, count))
        socket.onmessage?.({ data: JSON.stringify(frame) });
    },
    drop: () => socket.onclose?.(),
    async connect() {
      machine.start();
      machine.reconnect();
      await settled();
      // The second round is for a snapshot that the first one made the app ask for.
      for (let round = 0; round < 2; round++) {
        desk.deliver();
        await settled();
      }
    },
    /** Its own connection to Lever broke, but not the one to the phone. */
    renew() {
      started++;
      log = [];
      frames = [
        {
          type: "resync",
          cursor: cursor(),
          snapshot: { projects: projects(), threads: [], turns: [] },
        },
      ];
    },
    /** A host that starts anew knows nothing of before. */
    restart() {
      started++;
      log = [];
      socket.onclose?.();
    },
    list(shown: boolean) {
      open = shown;
      desk.publish({ type: "projects", projects: projects() });
    },
    revoke(on: boolean) {
      revoked = on;
      socket.onclose?.();
    },
  };
  await desk.connect();
  return desk;
}
