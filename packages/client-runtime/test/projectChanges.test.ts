import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import type { ArchiveScope, Project, Reply } from "@crowbar/contracts";
import {
  AuthError,
  FolderBrowser,
  ProjectChanges,
  type ArchiveReview,
  type ProjectNews,
} from "../src/index.ts";
import { desk, random } from "./desk.ts";

const SEEDS = 500;
const refused = (message: string): Reply => ({ type: "error", message });
const WAITING = refused("Waiting on desktop");
const nothing: ArchiveScope = {
  threads: 0,
  attached: 0,
  working: 0,
  requests: 0,
  queued: 0,
  waits: 0,
  schedules: 0,
  session_jobs: 0,
  actions: 0,
  reports: 0,
  windows: 0,
  working_titles: [],
  attached_titles: [],
};
const project = (id: string, details: Partial<Project["details"]> = {}): Project => ({
  id,
  name: id,
  details: { icon: "folder", pinned: false, archived: false, ...details },
});

async function setup(t: TestContext, ids: readonly string[]) {
  const host = await desk(t, []);
  host.listProjects(ids.map((id) => project(id)));
  const changes = new ProjectChanges(host.machine);
  const said: ProjectNews[] = [];
  changes.subscribe(() => {
    const { news } = changes.get();
    if (news && said.at(-1) !== news) said.push(news);
  });
  return { host, changes, said };
}

/** What the host does with a request, whatever becomes of its answer. */
function apply(projects: readonly Project[], { request }: { request: object }): Project[] {
  const asked = request as { type: string; project: string } & Record<string, unknown>;
  if (asked.type === "remove_project") return projects.filter(({ id }) => id !== asked.project);
  return projects.map((item) => {
    if (item.id !== asked.project) return item;
    const details = { ...item.details! };
    if (asked.type === "archive_project") details.archived = true;
    if (asked.type === "restore_project") details.archived = false;
    if (typeof asked.pinned === "boolean") details.pinned = asked.pinned;
    if (typeof asked.icon === "string") details.icon = asked.icon;
    return { ...item, details };
  });
}

test("each confirmed change goes out once, and an answer, a loss or the list settles it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (let seed = 1; seed <= SEEDS; seed++) await run(t, seed);
});

async function run(t: TestContext, seed: number) {
  const pick = random(seed);
  const ids = ["a", "b"];
  const { host, changes, said } = await setup(t, ids);
  const { machine } = host;
  const steps: string[] = [];
  const at = () => `seed ${seed}: ${steps.join(", ")}`;
  const seen = new Set<object>();
  const reviews: ArchiveReview[] = [];
  const revisions = new Set<string>();
  /** What was last asked of each project, if the list didn't show it already. */
  const wanted = new Map<string, (listed?: Project) => boolean>();
  /** The start of Lever that said a project waits. */
  const waits = new Map<string, number>();
  let confirmed = 0;
  let revision = 0;
  const truth = (id: string) => host.projects().find((item) => item.id === id);
  const listed = (id: string) => machine.getState().snapshot.projects.find((p) => p.id === id);
  let heard: ProjectNews | undefined;
  changes.subscribe(() => {
    const { news } = changes.get();
    if (!news || news === heard) return;
    heard = news;
    const { archived } = truth(news.project)?.details ?? {};
    const real = { archived: true, restored: false, removed: undefined }[news.type as "removed"];
    assert.equal(archived, real, `Said ${news.type}, which is not so. ${at()}`);
  });
  function want(id: string, wants: (listed?: Project) => boolean) {
    confirmed++;
    const status = changes.get().standings.get(id)?.status;
    if (status !== undefined && status !== "failed") return;
    if (wants(listed(id))) wanted.delete(id);
    else wanted.set(id, wants);
  }
  const archived = (item?: Project) => item?.details?.archived === true;

  const some = () => ids[pick(ids.length)]!;
  const next = () => {
    const items = host.pending();
    return items[pick(items.length || 1)];
  };
  const reply = (item: NonNullable<ReturnType<typeof next>>): Reply => {
    const { request } = item;
    if ("project" in request && !truth(request.project ?? ""))
      return refused("This project is no longer in the list.");
    if (request.type === "preview_project_archive") {
      const cursor = machine.getState().cursor!;
      return { type: "archive_preview", cursor, revision: `r${++revision}`, scope: nothing };
    }
    if (request.type === "update_project")
      return { type: "project_saved", project: request.project };
    return { type: "ok" };
  };
  const actions: Record<string, () => unknown> = {
    pin: () => {
      const [id, pinned] = [some(), pick(2) === 0];
      want(id, (item) => item?.details?.pinned === pinned);
      void changes.change(id, { type: "update", pinned });
    },
    restore: () => {
      const id = some();
      want(id, (item) => item?.details?.archived === false);
      void changes.change(id, { type: "restore" });
    },
    remove: () => {
      const id = some();
      want(id, (item) => !item);
      void changes.change(id, { type: "remove" });
    },
    review: () => {
      const id = some();
      want(id, archived);
      void changes.review(id).then((review) => review && reviews.push(review));
    },
    archive: () => {
      const review = reviews.splice(pick(reviews.length || 1), 1)[0];
      if (!review) return;
      want(review.project, archived);
      revisions.add(review.revision);
      void changes.archive(review);
    },
    "do, then answer": () => {
      const item = next();
      if (!item) return;
      const answer = reply(item);
      host.listProjects(apply(host.projects(), item));
      item.settle(answer);
    },
    "answer, then do": async () => {
      const item = next();
      if (!item) return;
      host.setProjects(apply(host.projects(), item));
      item.settle(reply(item));
      await flush();
      host.listProjects(host.projects());
    },
    "do elsewhere, then refuse, then tell": async () => {
      const item = next();
      if (!item) return;
      host.setProjects(apply(host.projects(), item));
      item.settle(refused("This project changed. Review it again before archiving."));
      await flush();
      host.listProjects(host.projects());
    },
    lose: () => {
      const item = next();
      if (item && pick(2)) host.listProjects(apply(host.projects(), item));
      item?.settle(host.lost());
    },
    refuse: () => next()?.settle(refused("This project changed. Review it again.")),
    forbid: () => next()?.settle(new AuthError(403)),
    wait: () => {
      const item = next();
      if (item?.request.type !== "archive_project") return;
      waits.set(item.request.project, host.restarts());
      item.settle(WAITING);
    },
    restart: host.restart,
    "go silent": host.goSilent,
    "change elsewhere": () =>
      host.listProjects(
        apply(host.projects(), {
          request: {
            type: ["archive_project", "restore_project", "update_project", "remove_project"][
              pick(4)
            ],
            project: some(),
            pinned: pick(2) === 0,
          },
        }),
      ),
    dismiss: () => changes.forget(some()),
    drop: host.drop,
    connect: host.connect,
  };
  const names = [...Object.keys(actions), "connect", "do, then answer", "review"];

  function check() {
    for (const item of host.pending()) {
      seen.add(item);
      if (item.request.type === "archive_project")
        assert.ok(revisions.has(item.request.revision), `Archived unasked. ${at()}`);
    }
    assert.ok(seen.size <= confirmed, `Asked again by itself. ${at()}`);
    assert.ok(said.length <= confirmed, `Said twice. ${at()}`);
  }
  for (let step = 0; step < 30; step++) {
    const name = names[pick(names.length)]!;
    steps.push(name);
    await actions[name]!();
    await flush();
    check();
  }
  steps.push("quiet");
  await host.connect();
  for (const item of host.pending()) item.settle(host.lost());
  await flush();
  await host.connect();
  await flush();
  check();
  for (const [id, { status }] of changes.get().standings) {
    assert.ok(status === "failed" || status === "waiting", `${id} is ${status}. ${at()}`);
    if (status === "failed")
      assert.ok(!wanted.get(id)?.(truth(id)), `${id} is as asked, and still failed. ${at()}`);
    else assert.equal(waits.get(id), host.restarts(), `Nobody waits for ${id}. ${at()}`);
    assert.ok(
      host.projects().some((item) => item.id === id),
      `${id} is gone and still followed. ${at()}`,
    );
  }
  await host.revoke();
  assert.equal(machine.getState().transport, "revoked");
  assert.deepEqual([changes.get().standings.size, changes.get().news], [0, undefined], at());
  machine.stop();
}

test("a lost answer is told by the list, and a later list takes the notice away", async (t) => {
  const { host, changes, said } = await setup(t, ["a", "b"]);
  const archived = changes.archive({ project: "a", name: "a", revision: "r", scope: nothing });
  const [item] = host.pending();
  item!.settle(host.lost());
  await archived;
  assert.equal(changes.get().standings.get("a")?.status, "failed");
  assert.equal(said.length, 0);
  host.listProjects(apply(host.projects(), item!));
  assert.equal(changes.get().standings.size, 0);

  const removed = changes.change("b", { type: "remove" });
  const [remove] = host.pending();
  host.listProjects(apply(host.projects(), remove!));
  remove!.settle(host.lost());
  await removed;
  assert.deepEqual(
    said.map(({ type, project: id }) => [type, id]),
    [["removed", "b"]],
  );
});

test("an undo that beats the archived list waits for the host, not for the old list", async (t) => {
  const { host, changes, said } = await setup(t, ["a"]);
  const archived = changes.archive({ project: "a", name: "a", revision: "r", scope: nothing });
  const [archive] = host.pending();
  archive!.settle({ type: "ok" });
  await archived;
  const undone = changes.change("a", { type: "restore" });
  host.list("t");
  void changes.change("a", { type: "remove" });
  assert.equal(host.pending().length, 1, "one thing at a time");
  assert.equal(changes.get().standings.get("a")?.status, "changing");
  const [restore] = host.pending();
  host.listProjects(apply(host.projects(), archive!));
  assert.equal(said.length, 1, "the list shows the archiving, not yet its undo");
  host.listProjects(apply(host.projects(), restore!));
  restore!.settle({ type: "ok" });
  await undone;
  assert.deepEqual(
    said.map(({ type }) => type),
    ["archived", "restored"],
  );
});

test("a wait for windows ends with the archiving, on a new connection, after a restart, or when it is dismissed", async (t) => {
  for (const end of ["archived", "connected anew", "restarted", "dismissed"]) {
    const { host, changes, said } = await setup(t, ["a"]);
    const asked = changes.archive({ project: "a", name: "a", revision: "r", scope: nothing });
    const [item] = host.pending();
    item!.settle(WAITING);
    await asked;
    host.list("t", { project: "a", closing: true });
    host.list("t", { project: "a" });
    assert.equal(changes.get().standings.get("a")?.status, "waiting", end);
    if (end === "connected anew") {
      host.drop();
      await host.connect();
    } else if (end === "restarted") host.restart();
    else if (end === "archived") host.listProjects(apply(host.projects(), item!));
    else changes.forget("a");
    assert.equal(changes.get().standings.size, 0, end);
    assert.equal(said.length, end === "archived" ? 1 : 0, end);
    host.machine.stop();
  }
});

test("a new project whose answer is lost counts once listed, and is never asked for again", async (t) => {
  for (const made of [true, false]) {
    const { host, changes, said } = await setup(t, ["a"]);
    const added = changes.add({ type: "create_project", parent: "Projects", name: "garden" });
    void changes.add({ type: "open_project", path: "x", project: null });
    assert.equal(host.pending().length, 1, "one at a time");
    if (made) host.listProjects([...host.projects(), { ...project("7"), name: "garden" }]);
    host.pending()[0]!.settle(host.lost());
    assert.equal(await added, made);
    assert.equal(host.pending().length, 0);
    assert.deepEqual(
      said.map(({ type, project: id }) => [type, id]),
      made ? [["added", "7"]] : [],
    );
    assert.equal(changes.get().adding?.status, made ? undefined : "failed");
    host.listProjects([...host.projects(), { ...project("8"), name: "garden" }]);
    assert.equal(changes.get().adding, undefined);
    host.machine.stop();
  }
});

test("a late answer about another folder never replaces the one shown", async (t) => {
  const { host } = await setup(t, []);
  const browser = new FolderBrowser(host.machine);
  const folders = (path: string): Reply => ({
    type: "folders",
    path,
    folders: [],
    repository: false,
    more: false,
  });
  const started = browser.start();
  host.pending()[0]!.settle(refused("Choose a folder in your home that is not hidden."));
  await flush();
  const [home] = host.pending();
  assert.deepEqual(home!.request, { type: "list_folders", path: "" });
  const gone = browser.go("Photos");
  host.pending()[1]!.settle(folders("Photos"));
  await gone;
  home!.settle(folders(""));
  await started;
  assert.deepEqual([browser.get().status, browser.get().path], ["ready", "Photos"]);
});

test("two new projects of one name leave a lost answer unconfirmed, so nobody is led to the wrong one", async (t) => {
  const { host, changes, said } = await setup(t, ["a"]);
  const added = changes.add({ type: "create_project", parent: "Projects", name: "garden" });
  const garden = (id: string) => ({ ...project(id), name: "garden" });
  host.listProjects([...host.projects(), garden("theirs"), garden("ours")]);
  host.pending()[0]!.settle(host.lost());
  assert.equal(await added, false);
  assert.equal(said.length, 0);
  host.list("t");
  assert.equal(changes.get().adding?.status, "failed");
  host.machine.stop();

  const late = await setup(t, ["a"]);
  const asked = late.changes.add({ type: "create_project", parent: "Projects", name: "garden" });
  late.host.listProjects([...late.host.projects(), garden("theirs")]);
  late.host.pending()[0]!.settle(late.host.lost());
  assert.equal(await asked, true);
  assert.equal(late.changes.get().news?.project, "theirs");
  late.host.listProjects([...late.host.projects(), garden("ours")]);
  assert.equal(late.changes.get().news, undefined, "a second one takes the offer away");
  late.host.machine.stop();

  const unsure = await setup(t, ["a"]);
  const open = unsure.changes.add({ type: "create_project", parent: "Projects", name: "garden" });
  unsure.host.listProjects([...unsure.host.projects(), garden("theirs")]);
  unsure.host.pending()[0]!.settle(unsure.host.lost());
  assert.equal(await open, true);
  unsure.host.drop();
  assert.equal(unsure.changes.get().news, undefined, "a list that may be old proves nothing");
});

test("Undo of an archiving is offered only while that one stands", async (t) => {
  for (const end of ["archived anew elsewhere", "a new snapshot", "gone"]) {
    const { host, changes } = await setup(t, ["a"]);
    const asked = changes.archive({ project: "a", name: "a", revision: "r", scope: nothing });
    const [item] = host.pending();
    item!.settle({ type: "ok" });
    await asked;
    host.list("t");
    assert.equal(changes.get().news?.type, "archived", "the list can trail the answer");
    host.listProjects([project("a", { archived: true })]);
    assert.equal(changes.get().news?.type, "archived");
    if (end === "gone") host.listProjects([]);
    else if (end === "a new snapshot") host.restart();
    else {
      host.listProjects([project("a")]);
      host.listProjects([project("a", { archived: true })]);
    }
    assert.equal(changes.get().news, undefined, end);
    host.machine.stop();
  }
});

test("no Undo is offered when a new snapshot came before the archiving was settled", async (t) => {
  const { host, changes } = await setup(t, ["a"]);
  const asked = changes.archive({ project: "a", name: "a", revision: "r", scope: nothing });
  const [item] = host.pending();
  // Another device restored it and archived it anew meanwhile.
  host.setProjects([project("a", { archived: true })]);
  host.restart();
  item!.settle({ type: "ok" });
  await asked;
  assert.equal(changes.get().news, undefined);
  assert.equal(changes.get().standings.size, 0);
});

test("a refused Undo is told although the list still trails the archiving", async (t) => {
  const { host, changes } = await setup(t, ["a"]);
  const asked = changes.archive({ project: "a", name: "a", revision: "r", scope: nothing });
  host.setProjects([project("a", { archived: true })]);
  host.pending()[0]!.settle({ type: "ok" });
  await asked;
  const undone = changes.change("a", { type: "restore" });
  host.pending()[0]!.settle(refused("Could not save or read project details."));
  await undone;
  assert.equal(changes.get().standings.get("a")?.status, "failed");
});

test("a refusal says nothing when the list already shows what was asked for", async (t) => {
  const { host, changes } = await setup(t, ["a"]);
  // As when another device restored it a moment ago, and an old Undo is tapped.
  const restored = changes.change("a", { type: "restore" });
  host.pending()[0]!.settle(refused("This project is not archived."));
  await restored;
  assert.equal(changes.get().standings.get("a"), undefined);
  const pinned = changes.change("a", { type: "update", pinned: true });
  host.pending()[0]!.settle(refused("This project is not available."));
  await pinned;
  assert.equal(changes.get().standings.get("a")?.status, "failed", "but a real one is told");
});

test("a wait that a stopped Lever told of holds nothing up", async (t) => {
  const { host, changes } = await setup(t, ["a"]);
  const asked = changes.archive({ project: "a", name: "a", revision: "r", scope: nothing });
  const [item] = host.pending();
  host.restart();
  item!.settle(WAITING);
  await asked;
  assert.equal(changes.get().standings.size, 0);
});
