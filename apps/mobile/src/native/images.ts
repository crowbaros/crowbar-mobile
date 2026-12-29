import { requireOptionalNativeModule } from "expo";
import type { ImageStore } from "@crowbar/client-runtime";

const native = requireOptionalNativeModule<{
  openImage(base64: string): Promise<{ id: string; thumbnail: number; original: number } | null>;
  dropImageOriginal(id: string): void;
  releaseImage(id: string): void;
}>("CrowbarNativeUI");

/** Images stay in native memory, so JS and React only ever hold their ids. */
export const imageStore: ImageStore<string> = {
  async open(base64) {
    if (!native) return null;
    const opened = await native.openImage(base64);
    if (!opened) return null;
    const { id, thumbnail, original } = opened;
    return { image: id, thumbnail, original };
  },
  dropOriginal: (id) => native?.dropImageOriginal(id),
  release: (id) => native?.releaseImage(id),
};
