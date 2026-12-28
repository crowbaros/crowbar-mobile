import type { ChangedFile } from "@crowbar/contracts";
import { readOutput } from "./content";

export type InspectorTextState = {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly text: string;
  readonly nextOffset: number | null;
  readonly error: string;
};

export type InspectorChangesState = {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly files: readonly ChangedFile[] | null;
  readonly error: string;
};

export function initialTextState(): InspectorTextState {
  return { status: "idle", text: "", nextOffset: 0, error: "" };
}

export function initialChangesState(): InspectorChangesState {
  return { status: "idle", files: null, error: "" };
}

export function createTextLoader(
  read: (offset: number) => Promise<{ text: string; next_offset: number | null }>,
  publish: (state: InspectorTextState) => void,
  initial: InspectorTextState = initialTextState(),
) {
  let generation = 0;
  let current = initial;

  function emit(next: InspectorTextState) {
    current = next;
    publish(next);
  }

  async function run(resetOffset: boolean) {
    const request = ++generation;
    const baseOffset = resetOffset ? 0 : current.nextOffset;
    emit({ ...current, status: "loading", error: "" });
    try {
      const next = await readOutput(
        { text: resetOffset ? "" : current.text, next_offset: baseOffset },
        read,
      );
      if (request !== generation) return;
      emit({
        status: "ready",
        text: next.text,
        nextOffset: next.next_offset,
        error: "",
      });
    } catch {
      if (request !== generation) return;
      emit({
        ...current,
        status: "error",
        error: "Could not read this output. Try again when connected.",
      });
    }
  }

  return {
    ensureLoaded() {
      if (current.status === "idle") return run(false);
    },
    loadMoreOrRefresh() {
      return run(current.nextOffset === null);
    },
    cancel() {
      generation++;
    },
  };
}

export function createChangesLoader(
  read: () => Promise<readonly ChangedFile[]>,
  publish: (state: InspectorChangesState) => void,
  initial: InspectorChangesState = initialChangesState(),
) {
  let generation = 0;
  let current = initial;

  function emit(next: InspectorChangesState) {
    current = next;
    publish(next);
  }

  async function run() {
    const request = ++generation;
    emit({ ...current, status: "loading", error: "" });
    try {
      const files = await read();
      if (request !== generation) return;
      emit({ status: "ready", files, error: "" });
    } catch {
      if (request !== generation) return;
      emit({
        ...current,
        status: "error",
        error: "Could not read the changed files. Try again when connected.",
      });
    }
  }

  return {
    ensureLoaded() {
      if (current.status === "idle") return run();
    },
    refresh() {
      return run();
    },
    cancel() {
      generation++;
    },
  };
}
