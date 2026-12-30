import type { ProjectCopy, Reply, Request } from "@crowbar/contracts";
import type { MachineClient } from "./client.ts";
import { refusalOf, type RefusedError } from "./errors.ts";
import { readPatiently } from "./projectReads.ts";

type Status = "loading" | "ready" | "failed";
type ProjectStart = Extract<Reply, { type: "project_start" }>;
export interface StartState {
  readonly status: Status;
  /** Stays from before while a newer one is asked for, and when that fails. */
  readonly start?: ProjectStart;
  readonly problem?: string;
}
export interface CopiesState {
  readonly status: Status;
  readonly list: readonly ProjectCopy[];
  readonly more: boolean;
  readonly problem?: string;
}

type Machine = Pick<MachineClient, "request" | "getState" | "subscribe">;
const isAnswer = ({ message }: RefusedError) => !message.startsWith("Lever is busy");

/** What is out for a project, on the connection it was asked on. */
type Asked = { readonly version: string; again: boolean };

/** Where threads of a project can work, as the host tells it. In memory only. */
export class ProjectPlaces {
  private readonly starts = new Map<string, StartState>();
  private readonly lists = new Map<string, CopiesState>();
  private readonly asked = new Map<string, Asked>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly machine: Machine) {
    machine.subscribe(() => {
      if (machine.getState().transport !== "revoked") return;
      if (!this.starts.size && !this.lists.size) return;
      this.starts.clear();
      this.lists.clear();
      this.asked.clear();
      this.publish();
    });
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  start = (project: string): StartState | undefined => this.starts.get(project);
  copies = (project: string): CopiesState | undefined => this.lists.get(project);

  /** Asks again what is known. A call while the answer is on its way asks once more after it. */
  look(project: string) {
    const key = "start:" + project;
    const asked = this.begin(key);
    if (!asked) return;
    const start = this.starts.get(project)?.start;
    this.starts.set(project, { status: "loading", start });
    this.publish();
    this.read({ type: "project_start", project }, key, asked)
      .then((reply): StartState => ({ status: "ready", start: reply }))
      .catch((error): StartState => ({ status: "failed", start, problem: refusalOf(error) }))
      .then((state) => {
        if (!this.end(key, asked)) return;
        this.starts.set(project, state);
        this.publish();
        if (asked.again) this.look(project);
      });
  }

  /** The newest ones, which is as many as the host gives at once. */
  loadCopies(project: string) {
    const key = "copies:" + project;
    const asked = this.begin(key);
    if (!asked) return;
    const { list = [], more = false } = this.lists.get(project) ?? {};
    this.lists.set(project, { status: "loading", list, more });
    this.publish();
    this.read({ type: "project_copies", project, before: null }, key, asked)
      .then(({ copies, before }): CopiesState => {
        return { status: "ready", list: copies, more: before !== null };
      })
      .catch((error): CopiesState => {
        return { status: "failed", list, more, problem: refusalOf(error) };
      })
      .then((state) => {
        if (!this.end(key, asked)) return;
        this.lists.set(project, state);
        this.publish();
        if (asked.again) this.loadCopies(project);
      });
  }

  private read<Type extends "project_start" | "project_copies">(
    request: Extract<Request, { type: Type }>,
    key: string,
    asked: Asked,
  ) {
    const send = (item: Request) => this.machine.request(item);
    return readPatiently<Type>(send, request, () => this.asked.get(key) === asked, isAnswer);
  }

  /** Nothing while another request for the same is out on this connection. */
  private begin(key: string): Asked | undefined {
    const { sync, registration, liveGeneration, cursor } = this.machine.getState();
    if (sync !== "live" || !registration.features.includes("projects")) return undefined;
    const version = `${liveGeneration}:${cursor?.epoch ?? ""}`;
    const known = this.asked.get(key);
    if (known?.version === version) {
      known.again = true;
      return undefined;
    }
    const asked = { version, again: false };
    this.asked.set(key, asked);
    return asked;
  }

  /** False for the answer of an older connection, once a newer one has been asked. */
  private end(key: string, asked: Asked) {
    if (this.asked.get(key) !== asked) return false;
    this.asked.delete(key);
    return true;
  }

  private publish() {
    for (const listener of Array.from(this.listeners)) listener();
  }
}
