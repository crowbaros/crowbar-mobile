import { requireOptionalNativeModule } from "expo";
import type { AttachmentFiles, Room, Taken } from "@crowbar/client-runtime";

const native = requireOptionalNativeModule<{
  readonly hasCamera: boolean;
  choose(source: string, limit: number): Promise<string | null>;
  take(batch: string, machine: string, room: Room): Promise<Taken[]>;
  drop(batch: string): void;
  read(machine: string, id: string, offset: number, length: number): Promise<string>;
  url(machine: string, id: string): string | null;
  remove(machine: string, ids: readonly string[]): void;
  keepOnly(machine: string, ids: readonly string[]): string[];
  keepMachines(ids: readonly string[]): void;
}>("CrowbarAttachments");

export function createAttachmentFiles(): AttachmentFiles {
  if (!native) throw new Error("This build has no CrowbarAttachments module.");
  const files = native;
  return {
    hasCamera: files.hasCamera,
    async choose(source, limit) {
      try {
        return await files.choose(source, limit);
      } catch (error) {
        throw new Error(
          Object(error).code === "camera_denied"
            ? "Allow camera access for Crowbar in Settings to take a photo."
            : "Could not open this. Try again.",
        );
      }
    },
    take: (batch, machine, room) => files.take(batch, machine, room),
    drop: (batch) => files.drop(batch),
    read: (machine, id, offset, length) => files.read(machine, id, offset, length),
    url: (machine, id) => files.url(machine, id),
    remove: (machine, ids) => files.remove(machine, ids),
    keepOnly: (machine, ids) => files.keepOnly(machine, ids),
    keepMachines: (ids) => files.keepMachines(ids),
  };
}
