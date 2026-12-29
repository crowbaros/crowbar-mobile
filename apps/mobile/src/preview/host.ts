import { Client, RevokedError, type Cache, type Registration } from "@crowbar/client-runtime";
import {
  type Event,
  type Frame,
  Reply,
  type Request,
  type Thread,
  type Turn,
} from "@crowbar/contracts";
import {
  directions,
  draft,
  harness,
  sampleChanges,
  sampleOutputs,
  samples,
  sceneThreads,
  thread,
  turn,
} from "./fixtures";
import { sampleImages } from "./images";
import { markdownSample, streamedMarkdown } from "./markdown";
import type { Scene } from "./scenes";

const machineId = "a".repeat(32);
const pageSize = 3;
const textPageSize = 16_000;
const connectDelay: Partial<Record<Scene, number>> = { reconnecting: 5500, offline: 1500 };
const imageDelay = (image: string) => (image === "slow" ? 8000 : 400);
const ok: Reply = { type: "ok" };
const noChanges = { files: 0, incomplete: false, with_others: 0 };

export function sampleClient(cache: Cache, scene: Scene) {
  const host = new SampleHost(scene);
  const client = new Client(cache, host);
  if (scene !== "pair") {
    cache.register({
      id: machineId,
      name: "Sample desktop",
      origin: "https://desktop.example.org",
      scopes:
        scene === "read-only" ? ["lever:read"] : ["lever:read", "lever:operate", "lever:secrets"],
    });
    cache.save(machineId, host.cursor(), host.snapshot());
    if (scene === "composer" || scene === "offline") cache.draft(machineId, "thread:thread", draft);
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
  private stream?: ReturnType<typeof setInterval>;
  private remaining = directions.match(/\S+\s*/g) ?? [];
  private first = true;
  private textReads = new Map<string, number>();

  private asleep: boolean;
  private failedImages = new Set<string>();

  constructor(private scene: Scene) {
    this.asleep = scene === "offline";
    if (scene === "empty") this.data = { projects: [], threads: [], turns: [] };
    if (scene === "markdown") this.data = markdownSample(false);
    if (scene === "markdown-stream") {
      this.data = markdownSample(true);
      this.remaining = streamedMarkdown.match(/[^]{1,24}/g) ?? [];
    }
    if (scene === "images" || scene === "outcomes" || scene === "queued") {
      const { thread, turns } = sceneThreads[scene]();
      this.data.threads.push(thread);
      this.data.turns.push(...turns);
    }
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
      threads,
      turns: threads.flatMap((t) => turns.filter((row) => row.thread === t.id).slice(-pageSize)),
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
          clearInterval(this.stream);
          this.stream = undefined;
          this.emit = undefined;
        }
      },
    };
    const open = setTimeout(
      () => {
        this.emit = receive;
        socket.onopen?.();
      },
      this.first ? (connectDelay[this.scene] ?? 0) : 0,
    );
    this.first = false;
    return socket as unknown as WebSocket;
  }

  private publish(event: Event) {
    this.sequence++;
    this.emit?.({ type: "event", cursor: this.cursor(), event });
  }

  private update(item: Thread, change: Partial<Thread>) {
    Object.assign(item, change);
    this.publish({ type: "threads", threads: [item], removed: [] });
  }

  /** Starts a turn while the list is live, which is the only way the client learns a start time. */
  private startRun() {
    const running = this.data.turns.find((row) => row.thread === "stream");
    if (this.scene !== "threads" || running?.state !== "running" || running.turn !== "1") return;
    running.state = "done";
    this.publish({ type: "turn", turn: running });
    const next = turn("stream", 2, "Compare both walks in the rain.", "", { state: "running" });
    this.data.turns.push(next);
    this.publish({ type: "turn", turn: next });
  }

  private streamAnswer(item: Thread, row: Turn) {
    if (this.stream || row.state !== "running") return;
    this.stream = setInterval(() => {
      const text = this.remaining.shift();
      if (text) {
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
  }

  private finish(item: Thread, row: Turn, state: "stopped" | "done") {
    clearInterval(this.stream);
    this.stream = undefined;
    row.state = state;
    this.publish({ type: "turn", turn: row });
    this.update(item, { working: false });
  }

  private send({ target, text }: Extract<Request, { type: "send" }>): Reply {
    const item =
      target.type === "new"
        ? thread("new-" + this.sequence, text.slice(0, 48), {
            project: target.project,
            instance: target.instance,
            model: target.model,
            mode: target.mode,
            effort: target.effort,
          })
        : this.data.threads.find((t) => t.id === target.thread);
    if (!item || item.archived) throw new Error("Unavailable sample thread");
    if (target.type === "new") this.data.threads.push(item);
    const turns = this.data.turns.filter((t) => t.thread === item.id);
    const latest = turns.at(-1);
    if (latest?.state === "running") {
      latest.rows.push({
        type: "steer",
        text,
        at: new TextEncoder().encode(latest.answer).length,
      });
      this.publish({ type: "turn", turn: latest });
    } else {
      this.update(item, { updated: String(101 + this.sequence) });
      const row = turn(
        item.id,
        turns.length + 1,
        text,
        "This reply stays in the preview. Open the sample again to reset the conversation.",
      );
      this.data.turns.push(row);
      this.publish({ type: "turn", turn: row });
    }
    return { type: "sent", thread: item.id };
  }

  /** Numbers every read from the start, so a scenario can tell loaded text from a second request. */
  private readText({ source, offset }: Extract<Request, { type: "read_text" }>) {
    const id = "id" in source ? source.id : source.type;
    const reads = (this.textReads.get(id) ?? 0) + (offset === 0 ? 1 : 0);
    this.textReads.set(id, reads);
    const refusals = this.textReads.get(id + ":refused") ?? 0;
    // Copying tries twice before it says that the rest is out of reach.
    if (id === "export" ? offset > 0 && refusals < 1 : id === "message" && refusals < 2) {
      this.textReads.set(id + ":refused", refusals + 1);
      throw new Error("This sample refuses its first tries.");
    }
    const text = `${sampleOutputs[id] ?? "No sample text"}\nSample read ${reads}`;
    const next = offset + textPageSize;
    return { text: text.slice(offset, next), next_offset: next < text.length ? next : null };
  }

  async request(_registration: Registration, request: Request): Promise<Reply> {
    if (request.type === "read_image") {
      await new Promise((resolve) => setTimeout(resolve, imageDelay(request.image)));
    }
    return Reply.parse(this.reply(request));
  }

  /** `failing` works from its second try on. */
  private image(id: string) {
    if (id === "failing" && !this.failedImages.has(id)) {
      this.failedImages.add(id);
      throw new Error("Sample image failure");
    }
    return sampleImages[id] ?? sampleImages.map;
  }

  private reply(request: Request): Reply {
    const cursor = this.cursor();
    switch (request.type) {
      case "projects":
        return { type: "projects", cursor, projects: this.data.projects };
      case "choices":
        return { type: "choices", cursor, instances: [harness] };
      case "threads":
        return {
          type: "threads",
          cursor,
          threads: this.data.threads.filter((t) => t.archived === request.archived),
        };
      case "send":
        return this.send(request);
    }
    const item = this.data.threads.find((t) => t.id === request.thread);
    if (!item) throw new Error("Unknown sample thread");
    const turns = this.data.turns.filter((t) => t.thread === item.id);
    switch (request.type) {
      case "turns": {
        const { before } = request;
        const page = turns.filter((t) => !before || BigInt(t.turn) < BigInt(before));
        const current = page.at(-1);
        if (current?.state === "running" && item.id !== "work" && item.id !== "queued")
          this.streamAnswer(item, current);
        return {
          type: "turns",
          cursor,
          turns: page.slice(-pageSize),
          more: page.length > pageSize,
        };
      }
      case "read_text":
        return { type: "text", cursor, ...this.readText(request) };
      case "turn_changes":
        return {
          type: "turn_changes",
          cursor,
          summary: turns.find((t) => t.turn === request.turn)?.changes ?? noChanges,
          files: sampleChanges[item.id] ?? [],
        };
      case "read_image":
        return { type: "image", cursor, ...this.image(request.image) };
      case "answer":
      case "answer_secret":
        this.update(item, {
          pending: item.pending.filter((p) => p.id !== request.prompt),
        });
        break;
      case "stop": {
        const current = turns.find((t) => t.turn === request.turn && t.state === "running");
        if (current) this.finish(item, current, "stopped");
        break;
      }
      case "seen":
      case "mark_unread":
        this.update(item, { unread: request.type === "mark_unread" });
        break;
      case "archive":
        this.update(item, { archived: request.archived });
        break;
      case "rename":
        this.update(item, { title: request.title });
        break;
      case "set_effort":
        this.update(item, { effort: request.effort });
        break;
      case "set_mode":
        this.update(item, { mode: request.mode });
        break;
      case "set_model":
        this.update(item, { instance: request.instance, model: request.model });
        break;
    }
    return ok;
  }
}
