import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { ProjectNote, Reply, Request } from "@crowbar/contracts";
import { AuthError } from "../src/index.ts";
import { random } from "./desk.ts";
import { projectDesk, type Pending } from "./projectDesk.ts";

const SEEDS = 600;
const PAGE = 100;

test("notes are shown whole and once each, and the host's last list is the last one shown", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
});

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  let count = 0;
  const note = (): ProjectNote => ({
    id: `n${++count}`,
    kind: "fact",
    text: `${count}`,
    source: null,
    source_unavailable: false,
    from_agent: false,
    updated: "1",
  });
  let list = Array.from({ length: [3, 150, 250][pick(3)]! }, note);
  /** How long the host's list has been, and nothing else can be a whole one. */
  const totals = new Set([list.length]);
  /** The host reads its notes as the request arrives, however long the answer takes. */
  const lists = new Map<Request, ProjectNote[]>();
  const host = await projectDesk(t, (request) => lists.set(request, list));
  const { notes } = host.machine;
  let unwatch = notes.watch("p");
  let watched = true;

  function save(next: ProjectNote[]) {
    list = next;
    totals.add(list.length);
    host.publish({ type: "notes_changed", project: "p" });
  }
  function answer(item: Pending | undefined) {
    if (item?.request.type !== "project_notes") return;
    const { before } = item.request;
    const list = lists.get(item.request)!;
    const from = before === null ? 0 : list.findIndex(({ id }) => id === before) + 1;
    const page = list.slice(from, from + PAGE);
    const more = list.length > from + PAGE;
    const reply: Reply =
      before !== null && from === 0
        ? { type: "error", message: "These notes changed. Read them again." }
        : {
            type: "project_notes",
            cursor: host.cursor(),
            notes: page,
            total: list.length,
            before: more ? page.at(-1)!.id : null,
          };
    item.settle(reply);
  }
  const moves: Record<string, () => unknown> = {
    answer: () => answer(host.pending()[0]),
    keep: () => save([note(), ...list]),
    "change one": () => {
      const old = list[pick(list.length || 1)];
      if (old) save([{ ...old, text: `${++count}` }, ...list.filter((other) => other !== old)]);
    },
    "forget one": () => save(list.filter((_, i) => i !== pick(list.length))),
    "forget most": () => save(list.slice(0, 2)),
    refuse: () => host.pending()[0]?.settle({ type: "error", message: "Lever is busy." }),
    lose: () => host.pending()[0]?.settle(new AuthError(0)),
    deliver: () => host.deliver(1),
    wait: () => t.mock.timers.tick(1000),
    "open or close": () => {
      if (watched) unwatch();
      else unwatch = notes.watch("p");
      watched = !watched;
    },
    drop: host.drop,
    connect: host.connect,
    "start the host anew": async () => {
      host.restart();
      await host.connect();
    },
  };
  const names = [...Object.keys(moves), "answer", "answer", "answer", "deliver", "connect"];
  notes.subscribe(() => {
    const shown = notes.get("p").notes;
    if (!shown) return;
    assert.equal(new Set(shown.map(({ id }) => id)).size, shown.length, `Twice. ${at()}`);
    assert.ok(totals.has(shown.length), `${shown.length} is a part. ${at()}`);
  });
  for (let step = 0; step < 30; step++) {
    const name = names[pick(names.length)]!;
    steps.push(name);
    await moves[name]!();
    await host.settled();
  }

  steps.push("quiet");
  if (!watched) notes.watch("p");
  await host.connect();
  host.deliver();
  if (notes.get("p").status === "failed") notes.refresh("p");
  for (let i = 0; i < 24; i++) {
    for (const item of host.pending()) answer(item);
    if (i < 6) t.mock.timers.tick(1000);
    await host.settled();
  }
  assert.equal(notes.get("p").status, "ready", at());
  assert.deepEqual(notes.get("p").notes, list, at());
  host.machine.stop();
}

test("without access nothing of a project is left, and it is read again once there is access", async (t) => {
  const host = await projectDesk(t);
  const { actions, notes } = host.machine;
  notes.watch("p");
  host.pending()[0]!.settle({
    type: "project_notes",
    cursor: host.cursor(),
    notes: [],
    total: 0,
    before: null,
  });
  actions.watch("p");
  host.pending()[0]!.settle({
    type: "project_actions",
    cursor: host.cursor(),
    revision: "r1",
    actions: [{ id: "test", name: "Test", command: "test", copy_setup: false }],
    runs: [],
  });
  await host.settled();
  assert.deepEqual([notes.get("p").notes, actions.get("p").actions?.length], [[], 1]);
  host.revoke(true);
  host.machine.reconnect();
  await host.settled();
  assert.equal(host.machine.getState().transport, "revoked");
  assert.deepEqual([notes.get("p").notes, actions.get("p").actions], [undefined, undefined]);
  const before = host.pending().length;
  host.revoke(false);
  host.machine.retryAuthentication();
  await host.settled();
  host.deliver();
  await host.settled();
  const again = host.pending().slice(before);
  assert.deepEqual(again.map(({ request }) => request.type).sort(), [
    "project_actions",
    "project_notes",
  ]);
});
