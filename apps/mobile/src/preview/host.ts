import { Client, RevokedError, type Cache, type Registration } from "@crowbar/client-runtime";
import {
  type Event,
  type Feature,
  type Frame,
  type Prompt,
  type QueuedState,
  Reply,
  type Request,
  type Row,
  type State,
  type Thread,
  type ThreadDetails,
  type Turn,
  type Work,
} from "@crowbar/contracts";
import { sampleCommands } from "./commands";
import { delegateThreads, SampleDelegates, stopsAnswer, waitingThread } from "./delegates";
import { diffPage, sampleDiffs } from "./diffs";
import {
  attachmentThread,
  longMessageThread,
  quoteThread,
  composeMessage,
  draftAttachments,
  sampleFiles,
  SampleUploads,
} from "./attachments";
import { threadDetails, turnDetails } from "./details";
import { detailThreads, markThreads } from "./detailThreads";
import { failureThread, interruptedThread, stillChecking } from "./failures";
import {
  dateTurns,
  directions,
  draft,
  sampleOutputs,
  samples,
  sceneThreads,
  thread,
  turn,
} from "./fixtures";
import { afterMove, chooseAccess, harnessDetails, harnesses, workCodex } from "./harnesses";
import { sampleImages } from "./images";
import { markdownSample, streamedMarkdown } from "./markdown";
import { longThread } from "./longThread";
import { SamplePlaces } from "./places";
import { runAnswers, runThreads } from "./runs";
import { manyProjects, SampleProjects } from "./projects";
import { SampleRuns } from "./projectActions";
import { notesPage } from "./projectNotes";
import type { Scene } from "./scenes";
import { searchSamples } from "./search";
import { actionThreads, SampleActions } from "./threadActions";

const newDraft = "Draw a map of the stations that stay open in winter.";
const machineId = "a".repeat(32);
const pageSize = 3;
/** The host's own, for the one thread that is long enough. */
const longPage = 64;
const textPageSize = 16_000;
const connectDelay: Partial<Record<Scene, number>> = { reconnecting: 5500, offline: 1500 };
/** Below the time that `ios:audit` waits for a screen to settle. */
const choicesDelay = 300;
const commandsDelay = 200;
const searchDelay = 300;
/** Long enough to see how far an upload is, and to take it back. */
const uploadDelay = 600;
/** Long enough to leave the sheet and try to send while a change is on its way. */
const slowChange = 15_000;
/** Long enough to see that a stop was asked for, and that its command ends some time later. */
const stopDelay = 600;
const stopping = 1500;
/** Lever leaves this on a command that only its harness could have stopped. */
const gaveUp = "The harness hasn’t stopped this command. Stop the thread to end all its work.";
const imageDelay = (image: string) => (image === "slow" ? 8000 : 400);
const ok: Reply = { type: "ok" };
const refused = (message: string): Reply => ({ type: "error", message });
const chooseFirst = "Choose access in the drawer or pass --mode before continuing this thread.";
const working = refused("This thread is already working on a turn.");
const wordsPerTick = 3;
const sampleReply =
  "This reply stays in the preview. Open the sample again to reset the conversation.";
const sceneSamples: Partial<Record<Scene, () => { thread: Thread; turns: Turn[] }>> = {
  ...sceneThreads,
  ...detailThreads,
  ...runThreads,
  activity: runThreads.background,
  failure: failureThread,
  "failure-read-only": failureThread,
  interrupted: interruptedThread,
  attachments: attachmentThread,
  search: longThread,
  "search-match": longThread,
  quotes: quoteThread,
  "long-message": longMessageThread,
  ...actionThreads,
};
const projectScenes: ReadonlySet<Scene> = new Set(["projects", "projects-archived"]);
const noChanges = { files: 0, incomplete: false, with_others: 0 };

const settled = new Set<QueuedState>(["sent", "dropped", "removed", "uncertain"]);

function worksOf(row: Row): Work[] {
  if (row.type === "work") return [row.work];
  if (row.type !== "subagent") return [];
  return row.items.flatMap((item) => (item.type === "work" ? [item.work] : []));
}

function endWork(work: Work, state: State) {
  work.state = state;
  delete work.background;
}

const seconds = () => Math.floor(Date.now() / 1000);

/** What runs in the background goes on after its turn. */
function settle(row: Row, state: State) {
  for (const work of worksOf(row)) {
    if (work.state === "running" && !work.background) endWork(work, state);
  }
  if (row.type === "subagent" && row.state === "running") row.state = state;
  if (row.type === "compaction" && row.state === "running")
    Object.assign(row, { state, ended: seconds() });
}

function ticks(text: string) {
  const words = text.match(/\s*\S+/g) ?? [];
  return Array.from({ length: Math.ceil(words.length / wordsPerTick) }, (_, i) =>
    words.slice(i * wordsPerTick, (i + 1) * wordsPerTick).join(""),
  );
}

type Answer = Extract<Request, { type: "answer" | "answer_secret" }>;

function accepts(prompt: Prompt, request: Answer) {
  if (request.type === "answer_secret") {
    if (prompt.type !== "secret") return false;
    const { answer } = request;
    return (
      answer.type === "decline" || prompt.fields.every((f) => f.optional || answer.values[f.name])
    );
  }
  const { answer, responses } = request;
  if (prompt.type === "permission") return prompt.answers.some((offered) => offered.id === answer);
  if (prompt.type === "secret") return false;
  const asked = prompt.questions.map((q) => q.id).sort();
  const answered = Object.keys(responses).filter((id) => responses[id]!.trim());
  return answered.sort().join() === asked.join();
}

const features: Feature[] = [
  "details",
  "commands",
  "history",
  "delegation",
  "diffs",
  "attachments",
  "projects",
];

export function sampleClient(cache: Cache, scene: Scene, held = false) {
  const host = new SampleHost(scene, held);
  const client = new Client(cache, host, sampleFiles());
  if (scene !== "pair") {
    cache.register({
      id: machineId,
      name: "Sample desktop",
      origin: "https://desktop.example.org",
      scopes:
        scene === "read-only" || scene === "failure-read-only"
          ? ["lever:read"]
          : ["lever:read", "lever:operate", "lever:secrets"],
      features,
    });
    cache.save(machineId, host.cursor(), host.snapshot(), [], features);
    if (scene === "attachments") draftAttachments(cache, machineId);
    if (scene === "composer" || scene === "offline") cache.draft(machineId, "thread:thread", draft);
    if (scene === "new-place" || scene === "place") {
      cache.draft(machineId, "new", newDraft);
      cache.draft(
        machineId,
        "new:choices",
        JSON.stringify({ project: "app", mode: "workspace-write" }),
      );
    }
    if (scene === "commands") cache.draft(machineId, "thread:commands", "/");
    if (scene === "offline") {
      const machine = client.machine(machineId);
      const reconnect = machine.reconnect.bind(machine);
      machine.reconnect = () => {
        host.wake();
        reconnect();
      };
    }
  }
  return client;
}

class SampleHost {
  private data = samples();
  private sequence = 0;
  private emit?: (frame: Frame) => void;
  private streams = new Map<string, ReturnType<typeof setInterval>>();
  /** The text each running thread has yet to say. A running thread without any stays as it is. */
  private remaining = new Map<string, string[]>([["stream", directions.match(/\S+\s*/g) ?? []]]);
  private first = true;
  private restarted = false;
  private textReads = new Map<string, number>();

  private asleep: boolean;
  private refusedSecret = false;
  private refusedChange = false;
  private refusedSearch = false;
  private failedImages = new Set<string>();
  private commandReads = new Map<string, number>();
  private stopsAsked = new Set<string>();
  private lostDiff = false;
  private uploads: SampleUploads;
  private places = new SamplePlaces();
  private actions = new SampleActions({
    data: () => this.data,
    publish: (event) => this.publish(event),
  });

  private projects = new SampleProjects({
    data: () => this.data,
    publish: (event) => this.publish(event),
  });
  private projectRuns = new SampleRuns(
    (event) => this.publish(event),
    () => this.publish({ type: "projects", projects: this.data.projects }),
  );
  private delegates = new SampleDelegates({
    data: () => this.data,
    publish: (event) => this.publish(event),
    stop: (item) => {
      const row = this.data.turns.filter(({ thread }) => thread === item.id).at(-1);
      if (row?.state === "running") this.finish(item, row, "stopped");
    },
  });

  constructor(
    private scene: Scene,
    private held: boolean,
  ) {
    this.asleep = scene === "offline";
    this.uploads = new SampleUploads(scene === "attachments");
    if (scene === "empty") this.data = { projects: [], threads: [], turns: [] };
    if (scene === "markdown") this.data = markdownSample(false);
    if (scene === "markdown-stream") {
      this.data = markdownSample(true);
      this.remaining.set("markdown", streamedMarkdown.match(/[^]{1,24}/g) ?? []);
    }
    if (projectScenes.has(scene)) {
      const more = manyProjects();
      this.data.projects.push(...more.projects);
      this.data.threads.push(...more.threads);
      this.data.turns.push(...more.turns);
    }
    const sample = sceneSamples[scene]?.();
    if (sample) {
      this.data.threads.push(sample.thread);
      this.data.turns.push(...sample.turns);
    }
    if (scene === "thread-marks") {
      const { threads, turns } = markThreads();
      this.data.threads.push(...threads);
      this.data.turns.push(...turns);
    }
    if (scene === "delegates" || scene === "delegate") {
      const { threads, turns, tasks, waits } = delegateThreads();
      this.data.threads.push(...threads);
      this.data.turns.push(...turns);
      this.delegates.add(tasks);
      this.data.waits = waits;
      // Word by word, so that there is time to steer it.
      this.remaining.set("d-stops", stopsAnswer.match(/\S+\s*/g) ?? []);
    }
    if (scene === "waits") {
      const { thread: item, turns, waits } = waitingThread();
      this.data.threads.push(item);
      this.data.turns.push(...turns);
      this.data.waits = waits;
    }
    for (const item of this.data.threads)
      dateTurns(
        item,
        this.data.turns.filter((row) => row.thread === item.id),
      );
    for (const [id, text] of Object.entries(runAnswers)) this.remaining.set(id, ticks(text));
  }

  wake() {
    this.asleep = false;
  }

  cursor() {
    return { epoch: machineId, sequence: String(this.sequence) };
  }

  snapshot() {
    const { projects, threads, turns } = this.data;
    return {
      projects,
      threads: threads.map((item) => this.actions.record(item)),
      turns: threads.flatMap((t) => turns.filter((row) => row.thread === t.id).slice(-pageSize)),
      waits: this.data.waits ?? [],
    };
  }

  async pair(): Promise<never> {
    throw new Error("Pairing is disabled during preview.");
  }

  async forget() {}

  async renew(item: Registration) {
    if (this.asleep) throw new Error("Offline preview");
    if (this.scene === "error" && this.first) {
      this.first = false;
      throw new RevokedError();
    }
    return item;
  }

  async socket() {
    const receive = (frame: Frame) => socket.onmessage?.({ data: JSON.stringify(frame) });
    const socket = {
      onopen: undefined as (() => void) | undefined,
      onmessage: undefined as ((message: { data: string }) => void) | undefined,
      send: () => {
        receive({
          type: "resync",
          cursor: this.cursor(),
          snapshot: this.snapshot(),
        });
        this.startRun();
      },
      close: () => {
        clearTimeout(open);
        if (this.emit === receive) {
          for (const id of this.streams.keys()) this.stopStream(id);
          this.emit = undefined;
        }
      },
    };
    const stays = this.held && this.scene === "reconnecting";
    const open = setTimeout(
      () => {
        if (stays) return;
        this.emit = receive;
        socket.onopen?.();
      },
      this.first ? (connectDelay[this.scene] ?? 0) : 0,
    );
    this.first = false;
    return socket as unknown as WebSocket;
  }

  private publish(sent: Event) {
    this.sequence++;
    if (sent.type === "threads") for (const id of sent.removed) this.stopStream(id);
    const event =
      sent.type === "threads"
        ? { ...sent, threads: sent.threads.map((item) => this.actions.record(item)) }
        : sent;
    this.emit?.({ type: "event", cursor: this.cursor(), event });
  }

  private update(item: Thread, change: Partial<Thread>) {
    Object.assign(item, change);
    this.publish({ type: "threads", threads: [item], removed: [] });
    this.delegates.follow(item);
  }

  /** What changes in a thread's details, if it has any. */
  private detail(item: Thread, change: Partial<ThreadDetails>) {
    return item.details && { details: { ...item.details, ...change } };
  }

  /** Starts a turn while the list is live, so that a clock begins as the list is looked at. */
  private startRun() {
    const running = this.data.turns.find(
      (row) => row.thread === "stream" && row.state === "running",
    );
    if (this.scene !== "threads" || !running || this.restarted) return;
    this.restarted = true;
    running.state = "done";
    running.details = turnDetails({ ...running.details, ended: seconds() });
    this.publish({ type: "turn", turn: running });
    const next = turn("stream", Number(running.turn) + 1, "Compare both walks in the rain.", "", {
      state: "running",
      details: turnDetails({ started: seconds() }),
    });
    this.data.turns.push(next);
    this.publish({ type: "turn", turn: next });
  }

  private stopStream(id: string) {
    clearInterval(this.streams.get(id));
    this.streams.delete(id);
  }

  /** Runs on once nothing is waiting for an answer. */
  private streamAnswer(item: Thread, row: Turn) {
    const remaining = this.remaining.get(item.id);
    if (!remaining || this.streams.has(item.id) || item.pending.length > 0) return;
    const timer = setInterval(() => {
      const text = remaining.splice(0, this.held ? Math.ceil(remaining.length / 2) : 1).join("");
      if (text) {
        if (this.held) {
          // Without text left, coming back after a lost connection says nothing more.
          this.stopStream(item.id);
          this.remaining.delete(item.id);
        }
        row.answer += text;
        this.publish({
          type: "answer_delta",
          thread: item.id,
          turn: row.turn,
          text,
        });
      } else {
        this.finish(item, row, "done");
      }
    }, 340);
    this.streams.set(item.id, timer);
  }

  /** Settles what the turn left open, as the host does. Stopping drops all that waits in the thread. */
  private finish(item: Thread, row: Turn, state: "stopped" | "done") {
    this.stopStream(item.id);
    for (const queued of row.queued) {
      if (!settled.has(queued.state)) queued.state = "queued";
    }
    for (const open of row.rows) settle(open, state);
    row.state = state;
    if (row.details) row.details = { ...row.details, ended: seconds() };
    if (state === "stopped") this.stopRest(item);
    this.publish({ type: "turn", turn: row });
    this.update(item, { working: false, pending: [], ...this.detail(item, { last_turn: state }) });
    const [behind] = this.waitingIn(item);
    if (state === "done" && behind) this.sendNext(item, behind);
  }

  private waitingIn({ id }: Thread) {
    return this.data.turns.filter(
      ({ thread, queued }) => thread === id && queued.some(({ state }) => state === "queued"),
    );
  }

  /** A stop also drops what waits in the thread, and its background commands end a while later. */
  private stopRest(item: Thread) {
    for (const row of this.waitingIn(item)) {
      for (const queued of row.queued) if (queued.state === "queued") queued.state = "dropped";
      this.publish({ type: "turn", turn: row });
    }
    setTimeout(() => {
      for (const row of this.data.turns.filter(({ thread }) => thread === item.id)) {
        const works = row.rows.flatMap(worksOf).filter(({ background }) => background);
        if (!works.length) continue;
        for (const work of works) endWork(work, "stopped");
        this.publish({ type: "turn", turn: row });
      }
    }, stopping);
  }

  /** The oldest waiting message goes out alone. The others stay with the turn they were left with. */
  private sendNext(item: Thread, behind: Turn) {
    const next = behind.queued.find((queued) => queued.state === "queued");
    if (!next) return;
    next.state = "sent";
    this.publish({ type: "turn", turn: behind });
    this.startTurn(item, next.text);
  }

  private startTurn(item: Thread, message: string) {
    this.remaining.set(item.id, ticks(sampleReply));
    this.update(item, { working: true });
    this.streamAnswer(item, this.respond(item, message, { answer: "", state: "running" }));
  }

  /** The host sends the turn again without its offer once the thread goes on. */
  private endOffer({ id }: Thread) {
    const row = this.data.turns.find(({ thread, details }) => thread === id && details?.retry);
    if (!row?.details) return;
    row.details.retry = null;
    this.publish({ type: "turn", turn: row });
  }

  private retry(item: Thread, { turn: id, repeat }: Extract<Request, { type: "retry" }>): Reply {
    const row = this.data.turns.find(({ thread, turn }) => thread === item.id && turn === id);
    const offer = row?.details?.retry;
    if (!row || !offer) return refused("The thread's newest message cannot be sent again.");
    if (item.mode === chooseAccess) return refused(chooseFirst);
    if (item.working) return working;
    const ask = offer.warning ?? (item.id === "interrupted" ? stillChecking : null);
    if (ask && !repeat) return { type: "confirm_retry", ask };
    this.endOffer(item);
    this.startTurn(item, row.message);
    return { type: "sent", thread: item.id };
  }

  private touch(item: Thread, change: Partial<Thread> = {}) {
    this.update(item, { updated: String(seconds()), order: String(this.sequence), ...change });
  }

  private respond(item: Thread, message: string, change?: Partial<Turn>) {
    const running = change?.state === "running";
    const last_turn = running ? ("running" as const) : ("done" as const);
    const count = this.data.turns.filter((t) => t.thread === item.id).length;
    const started = seconds();
    const row = turn(item.id, count + 1, message, sampleReply, {
      details: turnDetails({ started, ended: running ? null : started }),
      ...change,
    });
    this.data.turns.push(row);
    // After the turn is there, because the thread tells how many it has.
    this.touch(item, this.detail(item, { last_turn, suggestion: null, finished: false }));
    this.publish({ type: "turn", turn: row });
    return row;
  }

  private send(request: Extract<Request, { type: "send" }>): Reply {
    const { target, quotes = [], uploads = [] } = request;
    const text = composeMessage(quotes, request.text);
    const item =
      target.type === "new"
        ? thread("new-" + this.sequence, text.slice(0, 48) || "New thread", {
            project: target.project,
            instance: target.instance,
            model: target.model,
            mode: target.mode,
            effort: target.effort,
            details: threadDetails({
              ...harnessDetails(target.instance),
              switches: { ...target.switches },
            }),
          })
        : this.data.threads.find((t) => t.id === target.thread);
    if (!item || item.archived) throw new Error("Unavailable sample thread");
    if (item.mode === chooseAccess) return refused(chooseFirst);
    if (target.type === "new") this.data.threads.push(item);
    this.actions.keep(item);
    const attachments = this.uploads.claim(uploads);
    const sent = attachments.length ? { attachments } : {};
    const latest = this.data.turns.filter((t) => t.thread === item.id).at(-1);
    if (latest?.state === "running") {
      this.touch(item);
      latest.rows.push({
        type: "steer",
        text,
        at: new TextEncoder().encode(latest.answer).length,
        ...sent,
      });
      this.publish({ type: "turn", turn: latest });
    } else {
      const images = attachments.flatMap((a) => (a.type === "image" ? [a.image] : []));
      this.endOffer(item);
      this.respond(item, text, { ...sent, images });
    }
    return { type: "sent", thread: item.id };
  }

  private unqueue(turns: readonly Turn[], id: string): Reply {
    const row = turns.find(({ queued }) =>
      queued.some((item) => item.id === id && item.state === "queued"),
    );
    if (!row) return refused("That message no longer waits.");
    row.queued = row.queued.filter((item) => item.id !== id);
    this.publish({ type: "turn", turn: row });
    return ok;
  }

  private stopCommand(turns: readonly Turn[], id: string): Reply {
    const find = (row: Turn) =>
      row.rows.flatMap(worksOf).find((work) => work.id === id && work.background);
    const row = turns.find(find);
    if (!row || this.stopsAsked.has(id))
      return refused("That command has stopped or is already stopping.");
    this.stopsAsked.add(id);
    setTimeout(() => {
      const work = find(row);
      if (!work) return;
      if (id === "lifts-watch") work.preview = gaveUp;
      else endWork(work, "stopped");
      this.publish({ type: "turn", turn: row });
    }, stopping);
    return ok;
  }

  /** Numbers every read from the start, so a scenario can tell loaded text from a second request. */
  private readText({ source, offset }: Extract<Request, { type: "read_text" }>) {
    const id = "id" in source ? source.id : source.type;
    const reads = (this.textReads.get(id) ?? 0) + (offset === 0 ? 1 : 0);
    this.textReads.set(id, reads);
    const refuses = id === "message" || (id === "export" && offset > 0);
    if (refuses && !this.textReads.has(id + ":refused")) {
      this.textReads.set(id + ":refused", 1);
      throw new Error("This sample refuses its first try.");
    }
    const text = `${sampleOutputs[id] ?? "No sample text"}\nSample read ${reads}`;
    const next = offset + textPageSize;
    return { text: text.slice(offset, next), next_offset: next < text.length ? next : null };
  }

  async request(_registration: Registration, request: Request): Promise<Reply> {
    if (request.type === "choices") {
      await new Promise((resolve) => setTimeout(resolve, choicesDelay));
    }
    if (request.type === "commands") {
      await new Promise((resolve) => setTimeout(resolve, commandsDelay));
    }
    if (request.type === "search") {
      await new Promise((resolve) => setTimeout(resolve, searchDelay));
    }
    if (request.type === "append_upload" && request.data_base64) {
      await new Promise((resolve) => setTimeout(resolve, uploadDelay));
    }
    if (request.type === "read_image") {
      await new Promise((resolve) => setTimeout(resolve, imageDelay(request.image)));
    }
    if (request.type === "unqueue" || request.type === "stop_command") {
      await new Promise((resolve) => setTimeout(resolve, stopDelay));
    }
    if (request.type === "set_mode" && request.thread === "full-access") {
      if (request.mode === "workspace-write") {
        // Agrees, but the event that shows it gets lost.
        const item = this.data.threads.find((t) => t.id === request.thread);
        if (item) item.mode = request.mode;
        this.sequence++;
        return ok;
      }
      await new Promise((resolve) => setTimeout(resolve, slowChange));
      // Refuses to give up full access at first, and works from the second try on.
      if (!this.refusedChange) {
        this.refusedChange = true;
        return refused("Sample change failure");
      }
    }
    return Reply.parse(await this.reply(request));
  }

  /** `failing` works from its second try on. */
  private image(id: string) {
    if (id === "failing" && !this.failedImages.has(id)) {
      this.failedImages.add(id);
      throw new Error("Sample image failure");
    }
    return sampleImages[id] ?? sampleImages.map;
  }

  /** `opencode` takes three tries to say what it offers, and `local` never does. */
  private commands({ thread: id, instance }: Extract<Request, { type: "commands" }>): Reply {
    const harness = instance ?? this.data.threads.find((t) => t.id === id)?.instance ?? "";
    const reads = (this.commandReads.get(harness) ?? 0) + 1;
    this.commandReads.set(harness, reads);
    const known = harness !== "local" && (harness !== "opencode" || reads > 2);
    const commands = known ? [...(sampleCommands[harness] ?? [])] : [];
    return { type: "commands", cursor: this.cursor(), commands, known, more: false };
  }

  /** "busy" is refused once, as when other devices search too. */
  private search(request: Extract<Request, { type: "search" }>): Reply {
    if (request.text === "busy" && !this.refusedSearch) {
      this.refusedSearch = true;
      return refused("Search is busy. Try again.");
    }
    return searchSamples(this.data, request);
  }

  private instances() {
    return this.scene === "thread-marks" ? [...harnesses, workCodex] : [...harnesses];
  }

  private reply(request: Request): Reply | Promise<Reply> {
    const cursor = this.cursor();
    switch (request.type) {
      case "projects":
        return { type: "projects", cursor, projects: this.data.projects };
      case "choices":
        return {
          type: "choices",
          cursor,
          instances: this.instances(),
        };
      case "threads":
        return {
          type: "threads",
          cursor,
          threads: this.data.threads.filter((t) => t.archived === request.archived),
        };
      case "send":
        return this.places.send(request, () => this.send(request));
      case "commands":
        return this.commands(request);
      case "search":
        return this.search(request);
      case "begin_upload":
      case "append_upload":
      case "cancel_upload":
        return this.uploads.reply(request);
      case "preview_project_archive":
      case "archive_project":
      case "restore_project":
      case "remove_project":
      case "update_project":
      case "list_folders":
      case "open_project":
      case "create_project":
        return this.projects.reply(request, cursor);
      case "project_start":
      case "project_copies":
      case "prepare_copy":
      case "cancel_copy":
        return this.places.reply(request, cursor);
      case "project_actions":
        return { type: "project_actions", cursor, ...this.projectRuns.list(request.project) };
      case "project_notes":
        return { type: "project_notes", cursor, ...notesPage(request) };
      case "run_action":
        return this.projectRuns.run(request);
      case "stop_action":
        return this.projectRuns.stop(request.run);
      case "waits":
      case "end_wait":
      case "tasks":
      case "withdraw_task":
      case "stop_group":
        return this.delegates.reply(request, cursor);
    }
    if (!("thread" in request)) throw new Error("Unknown sample request");
    const item = this.data.threads.find((t) => t.id === request.thread);
    if (!item) throw new Error("Unknown sample thread");
    const turns = this.data.turns.filter((t) => t.thread === item.id);
    switch (request.type) {
      case "turns": {
        const { before } = request;
        const page = turns.filter((t) => !before || BigInt(t.turn) < BigInt(before));
        const current = page.at(-1);
        if (current?.state === "running") this.streamAnswer(item, current);
        const size = item.id === "search-match" ? longPage : pageSize;
        return {
          type: "turns",
          cursor,
          turns: page.slice(-size),
          more: page.length > size,
        };
      }
      case "read_text":
        return { type: "text", cursor, ...this.readText(request) };
      case "turn_changes":
        if (item.archived) return refused("Lever could not complete this request.");
        return {
          type: "turn_changes",
          cursor,
          summary: turns.find((t) => t.turn === request.turn)?.changes ?? noChanges,
          files: (sampleDiffs[item.id] ?? []).map(({ path, kind }) => ({ path, kind })),
        };
      case "read_diff": {
        if (item.archived) return refused("These changes are unavailable.");
        const file = sampleDiffs[item.id]?.[request.file];
        if (file?.path !== request.path) return refused("This file is not in these changes.");
        if (file.path === "src/fares.ts" && item.id === "changes" && !this.lostDiff) {
          this.lostDiff = true;
          throw new Error("This sample loses its first reply.");
        }
        return { type: "diff", cursor, diff: diffPage(file, request.offset) };
      }
      case "read_image":
        return { type: "image", cursor, ...this.image(request.image) };
      case "answer":
      case "answer_secret": {
        const prompt = item.pending.find((p) => p.id === request.prompt);
        if (!prompt) return refused("This request is unavailable.");
        if (!accepts(prompt, request)) return refused("This request does not offer that answer.");
        if (item.id === "private-retry" && prompt.type === "secret" && !this.refusedSecret) {
          this.refusedSecret = true;
          throw new Error("Sample answer failure");
        }
        this.update(item, {
          pending: item.pending.filter((p) => p !== prompt),
        });
        const current = turns.at(-1);
        if (current?.state !== "running") break;
        if (request.answer === "cancel") this.finish(item, current, "stopped");
        else this.streamAnswer(item, current);
        break;
      }
      case "stop": {
        const current = turns.at(-1);
        const named = turns.find(({ turn }) => turn === request.turn);
        // A stop of an older turn asks only that turn's commands, and nothing is dropped.
        if (named && named !== current)
          for (const { id, background } of named.rows.flatMap(worksOf))
            if (background) this.stopCommand([named], id);
        if (!current || named !== current) break;
        if (current.state === "running") this.finish(item, current, "stopped");
        else this.stopRest(item);
        break;
      }
      case "retry":
        return this.retry(item, request);
      case "unqueue":
        return this.unqueue(turns, request.queued);
      case "stop_command":
        return this.stopCommand(turns, request.work);
      case "seen":
      case "mark_unread":
        this.update(item, { unread: request.type === "mark_unread" });
        break;
      case "archive":
        if (!request.archived) this.actions.keep(item);
        this.update(item, { archived: request.archived });
        break;
      case "rename":
        this.update(item, { title: request.title });
        break;
      case "delete":
      case "finish":
      case "fork":
      case "regenerate_title":
        return this.actions.reply(item, request);
      case "set_effort":
        if (item.working) return working;
        this.update(item, { effort: request.effort });
        break;
      case "set_switch": {
        if (item.working) return working;
        const { switch: id, on } = request;
        const model = this.instances()
          .find((h) => h.id === item.instance)
          ?.models.find((m) => m.id === item.model);
        if (on && !model?.switches?.some((s) => s.id === id))
          return refused("This model does not have that switch.");
        const switches = { ...item.details?.switches, [id]: on };
        this.update(item, { ...this.detail(item, { switches }) });
        break;
      }
      case "set_mode":
        if (item.working) return working;
        this.update(item, { mode: request.mode });
        break;
      case "set_model": {
        if (item.working) return working;
        const { instance, model } = request;
        const same = instance === item.instance && model === item.model;
        this.update(item, {
          instance,
          model,
          ...afterMove(item, instance, model),
          ...this.detail(item, { ...harnessDetails(instance), ...(!same && { switches: {} }) }),
        });
        break;
      }
    }
    return ok;
  }
}
