import type { AttachmentFiles, Staged, Taken } from "../src/index.ts";

export type SampleFile = {
  readonly kind: "image" | "document";
  readonly name: string;
  readonly data: Uint8Array;
};

const bytes = (length: number) => Uint8Array.from({ length }, (_, at) => (at * 31 + length) % 251);
export const sampleFile = (kind: SampleFile["kind"], name: string, length: number): SampleFile => ({
  kind,
  name,
  data: bytes(length),
});

/** Private storage in memory. `batches` is what the pickers left behind. */
export function sampleFiles() {
  const batches = new Map<string, readonly (SampleFile | Exclude<Taken, Staged>)[]>();
  const kept = new Map<string, { machine: string; data: Uint8Array }>();
  let made = 0;
  const files = {
    batches,
    kept,
    hasCamera: true,
    choose: async (): Promise<string | null> => null,
    async take(batch: string, machine: string): Promise<readonly Taken[]> {
      const items = batches.get(batch) ?? [];
      batches.delete(batch);
      return items.map((item) => {
        if (item.kind === "refused") return item;
        const id = `file-${++made}`;
        kept.set(id, { machine, data: item.data });
        return { kind: item.kind, id, name: item.name, bytes: item.data.length };
      });
    },
    drop: (batch) => void batches.delete(batch),
    async read(_machine, id, offset, length) {
      const file = kept.get(id);
      if (!file) throw new Error("No such file.");
      return Buffer.from(file.data.subarray(offset, offset + length)).toString("base64");
    },
    url: () => null,
    remove(_machine, ids) {
      for (const id of ids) kept.delete(id);
    },
    keepOnly(machine, ids) {
      for (const [id, file] of kept)
        if (file.machine === machine && !ids.includes(id)) kept.delete(id);
      return ids.filter((id) => kept.has(id));
    },
    keepMachines(ids) {
      for (const [id, { machine }] of kept) if (!ids.includes(machine)) kept.delete(id);
    },
  } satisfies AttachmentFiles & { batches: unknown; kept: unknown };
  return files;
}
