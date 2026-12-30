import type { MachineClient } from "./client.ts";
import { refusalOf } from "./errors.ts";

export interface FolderView {
  /** `failed`: nothing could be read yet. */
  readonly status: "loading" | "ready" | "failed";
  /** From the person's home, which is the empty one. The one whose folders are shown. */
  readonly path: string;
  readonly folders: readonly string[];
  /** The root of a Git repository. */
  readonly repository: boolean;
  /** There may be folders that are not listed. */
  readonly more: boolean;
  /** Why the folder asked for last can't be shown. The one before it stays. */
  readonly problem?: string;
}

const START = "Projects";
const HOME = "";

/** Goes through the folders of the person's home on the host, for as long as a sheet is open. */
export class FolderBrowser {
  private view: FolderView = {
    status: "loading",
    path: HOME,
    folders: [],
    repository: false,
    more: false,
  };
  private listeners = new Set<() => void>();
  private asked = 0;
  private target = START;
  private shown = false;

  constructor(private readonly machine: Pick<MachineClient, "request">) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  get = () => this.view;

  /**
   * Begins where Lever puts projects. Not everybody has that folder, and then it is the home. Once
   * something is shown, this only reads again what could not be read.
   */
  async start(): Promise<void> {
    if (this.view.status === "ready" && !this.view.problem) return;
    if (this.shown) return this.go(this.target);
    if (await this.read(START, true)) return;
    await this.go(HOME);
  }

  /** The newest wins. What is shown stays until it is there, and also when it can't be read. */
  async go(path: string): Promise<void> {
    await this.read(path, false);
  }

  /** False when the host refused and nothing newer was asked for. */
  private async read(path: string, quiet: boolean): Promise<boolean> {
    const asked = ++this.asked;
    this.target = path;
    this.show({ ...this.view, status: "loading", problem: undefined });
    try {
      const reply = await this.machine.request({ type: "list_folders", path });
      if (reply.type !== "folders") throw new Error("Unexpected reply.");
      if (asked !== this.asked) return true;
      const { folders, repository, more } = reply;
      this.shown = true;
      this.show({ status: "ready", path: reply.path, folders, repository, more });
    } catch (error) {
      if (asked !== this.asked) return true;
      const refusal = refusalOf(error);
      if (quiet && refusal !== undefined) return false;
      const problem = refusal ?? "Could not read this folder. Try again.";
      this.show({ ...this.view, status: this.shown ? "ready" : "failed", problem });
    }
    return true;
  }

  private show(view: FolderView) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}
