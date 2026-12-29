import { requireOptionalNativeModule } from "expo";
import type { ImageStore } from "@crowbar/client-runtime";

const native = requireOptionalNativeModule<{
  openImage(base64: string): Promise<{ id: string; bytes: number } | null>;
  releaseImage(id: string): void;
}>("CrowbarNativeUI");

/** Images stay in native memory, so JS and React only ever hold their ids. */
export const imageStore: ImageStore<string> = {
  async open(base64) {
    if (!native) return null;
    const opened = await native.openImage(base64);
    return opened && { image: opened.id, bytes: opened.bytes };
  },
  release: (id) => native?.releaseImage(id),
};
