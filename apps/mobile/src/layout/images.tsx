import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ImageCache, type ImageState, type MachineClient } from "@crowbar/client-runtime";
import { ImageViewer } from "../components/ui";
import { imageStore } from "../native/images";
import type { createImageViewer } from "./imageViewer";
import { useSession } from "./session";

const caches = new WeakMap<MachineClient, ImageCache<string>>();

export function imagesOf(machine: MachineClient) {
  const known = caches.get(machine);
  if (known) return known;
  const cache = new ImageCache((request, signal) => machine.request(request, signal), imageStore);
  caches.set(machine, cache);
  return cache;
}

/** Rendering an image asks for it and keeps its thumbnail until the row is gone. */
export function useTurnImage(thread: string, turn: string, image: string) {
  const images = imagesOf(useSession().machine!);
  const state = useSyncExternalStore(
    (listener) => images.watch(thread, image, listener, { group: turn }),
    () => images.getState(thread, image),
  );
  return { state, retry: () => images.retry(thread, image) };
}

/** What the viewer says in place of an image, or below one that only has its thumbnail. */
function imageProblem(state: ImageState<string>) {
  const ready = state.status === "ready";
  const image = ready ? "the full image" : "this image";
  switch (ready ? state.original : state.status) {
    case "offline":
      return { message: `Connect to load ${image}.` };
    case "failed":
      return { message: `Could not load ${image}.`, retry: "Try again" };
    case "unsupported":
      return { message: "This image can’t be displayed." };
  }
}

/** Follows one machine's connection, and forgets its images once it is left or its access ends. */
export function MachineImages({
  machine,
  viewer,
}: {
  readonly machine: MachineClient;
  readonly viewer: ReturnType<typeof createImageViewer>;
}) {
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- tie private in-memory images to the machine's connection, access and OS memory warnings
  useEffect(() => {
    const images = imagesOf(machine);
    let revoked = false;
    function follow() {
      const { sync, transport } = machine.getState();
      if (transport === "online" && sync === "live") images.connect();
      else if (transport === "online" || transport === "connecting") images.pause();
      else images.disconnect();
      if (transport === "revoked" && !revoked) {
        viewer.close();
        images.clear();
      }
      revoked = transport === "revoked";
    }
    const stop = machine.subscribe(follow);
    follow();
    const memory = AppState.addEventListener("memoryWarning", () => images.trim());
    return () => {
      stop();
      memory.remove();
      images.disconnect();
      images.clear();
    };
  }, [machine, viewer]);
  return null;
}

export function ImageViewerHost({
  viewer,
}: {
  readonly viewer: ReturnType<typeof createImageViewer>;
}) {
  const view = useSyncExternalStore(viewer.subscribe, viewer.getView);
  // oxlint-disable-next-line crowbar/no-unreasoned-state-sync -- unmounting removes the native viewer without an event, so settle what waits for it
  useLayoutEffect(() => viewer.dismissed, [viewer]);
  if (!view) return null;
  const { id, gallery, states, open } = view;
  return (
    <ImageViewer
      key={id}
      open={open}
      startIndex={gallery.index}
      pages={states.map((state, index) => ({
        source: gallery.sources[index],
        label: states.length > 1 ? `Image ${index + 1} of ${states.length}` : "Image",
        image: state.status === "ready" ? state.image : undefined,
        ...imageProblem(state),
      }))}
      onPageChange={viewer.showPage}
      onRetry={viewer.retry}
      onDismiss={viewer.dismissed}
    />
  );
}
