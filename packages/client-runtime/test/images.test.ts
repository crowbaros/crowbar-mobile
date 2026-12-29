import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import type { Reply, Request } from "@crowbar/contracts";
import { ImageCache } from "../src/index.ts";

type Pending = { resolve: (reply: Reply) => void; reject: (reason: Error) => void };

const cursor = { epoch: "a".repeat(32), sequence: "1" };

function setup(limits = { bytes: 100, requests: 2 }) {
  const pending = new Map<string, Pending>();
  const asked: string[] = [];
  const signals: AbortSignal[] = [];
  const held = new Set<string>();
  const originals = new Set<string>();
  let peak = 0;
  let opened = 0;
  const cache = new ImageCache<string>(
    (request: Request, signal: AbortSignal) => {
      assert.ok(request.type === "read_image");
      const { image } = request;
      asked.push(image);
      signals.push(signal);
      return new Promise((resolve, reject) => {
        pending.set(image, { resolve, reject });
        peak = Math.max(peak, pending.size);
      });
    },
    {
      // Sample data is "<name>:<bytes>", a tenth of it thumbnail, or anything else for no image.
      open: async (data) => {
        const [name, bytes] = data.split(":");
        if (!bytes) return null;
        const image = `${name}${++opened}`;
        held.add(image);
        originals.add(image);
        return { image, thumbnail: Number(bytes) * 0.1, original: Number(bytes) * 0.9 };
      },
      dropOriginal: (image) => void originals.delete(image),
      release: (image) => {
        held.delete(image);
        originals.delete(image);
      },
    },
    limits,
  );
  async function settle(image: string, act: (reply: Pending) => void) {
    const reply = pending.get(image);
    assert.ok(reply, `${image} was asked for`);
    pending.delete(image);
    act(reply);
    await flush();
  }
  return {
    cache,
    asked,
    signals,
    held: () => Array.from(held),
    originals: () => Array.from(originals),
    peak: () => peak,
    status: (image: string) => cache.getState("t", image).status,
    watch: (image: string, options?: { group?: unknown; original?: boolean }) =>
      cache.watch("t", image, () => {}, options),
    answer: (image: string, data = `${image}:40`, mime_type = "image/png") =>
      settle(image, (reply) =>
        reply.resolve({ type: "image", cursor, mime_type, data_base64: data }),
      ),
    /** Answers the request that is open now, even after another one for the same image. */
    late: (image: string) => {
      const reply = pending.get(image);
      return async (data: string) => {
        reply?.resolve({ type: "image", cursor, mime_type: "image/png", data_base64: data });
        await flush();
      };
    },
    fail: (image: string) => settle(image, (reply) => reply.reject(new Error("no"))),
  };
}

test("callers share one request, few run at once, and an image scrolled past is never asked for", async () => {
  const { cache, asked, peak, status, watch, answer } = setup();
  let seen = 0;
  cache.watch("t", "a", () => seen++);
  const stops = ["a", "b", "c", "d"].map((image) => watch(image));
  assert.deepEqual(asked, [], "nothing is asked for before the machine is live");
  cache.connect();
  assert.deepEqual(asked, ["d", "c"], "the newest rows come first");
  stops[1]();
  await answer("d");
  await answer("a");
  assert.equal(seen, 1);
  assert.deepEqual(asked, ["d", "c", "a"]);
  assert.equal(status("a"), "ready");
  assert.equal(peak(), 2);
  watch("a");
  assert.equal(asked.length, 3, "a cached image is not fetched again");
});

test("the newest turn loads first, and its images in reading order", async () => {
  const { cache, asked, watch, answer } = setup();
  for (const image of ["a1", "a2"]) watch(image, { group: "a" });
  for (const image of ["b1", "b2", "b3"]) watch(image, { group: "b" });
  cache.connect();
  for (const image of ["b1", "b2", "b3", "a1", "a2"]) await answer(image);
  assert.deepEqual(asked, ["b1", "b2", "b3", "a1", "a2"]);
});

test("memory stays bounded: originals go first, then rows that are gone, and mounted rows keep a thumbnail", async () => {
  const { cache, asked, held, originals, status, watch, answer } = setup();
  cache.connect();
  const stops = new Map<string, () => void>();
  for (const image of ["a", "b", "c"]) {
    stops.set(image, watch(image));
    await answer(image);
  }
  assert.deepEqual(held(), ["a1", "b2", "c3"]);
  assert.deepEqual(originals(), ["b2", "c3"], "one turn cannot hold more than the limit");
  stops.get("a")!();
  cache.trim();
  assert.deepEqual([held(), originals()], [["b2", "c3"], []]);
  assert.deepEqual([status("a"), status("b")], ["loading", "ready"]);
  assert.equal(asked.length, 3, "an inline image does not ask for its original again");

  const close = watch("b", { original: true });
  assert.deepEqual([asked.at(-1), status("b")], ["b", "ready"], "the thumbnail stays up meanwhile");
  await answer("b");
  cache.trim();
  assert.deepEqual([held(), originals()], [["c3", "b4"], ["b4"]], "what is open full screen stays");
  close();
  cache.trim();
  assert.deepEqual([held(), originals()], [["c3", "b4"], []]);
});

test("an original that cannot be fetched again leaves the thumbnail, and is retried once reopened", async () => {
  const { cache, asked, status, watch, answer, fail } = setup();
  cache.connect();
  watch("a");
  await answer("a");
  cache.trim();
  watch("a", { original: true });
  await fail("a");
  assert.equal(status("a"), "ready");
  assert.equal(asked.length, 2);
  watch("a", { original: true });
  assert.equal(asked.length, 3);
});

test("a dropped connection gives up its requests, even ones that never settle, and asks again once live", async () => {
  const { cache, asked, signals, held, status, watch, answer, late } = setup();
  cache.connect();
  watch("a");
  watch("b");
  const hung = late("a");
  cache.disconnect();
  assert.deepEqual([status("a"), signals[0].aborted], ["offline", true]);
  cache.connect();
  watch("c");
  assert.equal(status("a"), "loading");
  assert.deepEqual(asked, ["a", "b", "b", "a"]);
  await answer("b");
  assert.deepEqual(asked.slice(4), ["c"]);
  await hung("old:40");
  assert.equal(status("a"), "loading", "a reply from the old connection is dropped");
  assert.deepEqual(held(), ["b1"]);
  await answer("a");
  cache.disconnect();
  assert.equal(status("a"), "ready", "a loaded image stays while offline");
});

test("a refused image waits for a retry", async () => {
  const { cache, asked, status, watch, answer, fail } = setup();
  cache.connect();
  watch("a");
  await fail("a");
  assert.equal(status("a"), "failed");
  assert.equal(asked.length, 1);
  cache.retry("t", "a");
  await answer("a");
  assert.equal(status("a"), "ready");
});

test("clearing frees every image and a late reply cannot bring one back", async () => {
  const { cache, held, status, watch, answer } = setup();
  cache.connect();
  watch("a");
  await answer("a");
  watch("b");
  cache.disconnect();
  cache.clear();
  assert.deepEqual(held(), []);
  assert.equal(status("a"), "offline");
  await answer("b");
  assert.deepEqual(held(), []);
  assert.equal(status("b"), "offline");
});

test("only the four image types reach the decoder, and bytes it refuses are not asked for again", async () => {
  const { cache, asked, held, status, watch, answer } = setup();
  cache.connect();
  watch("svg");
  await answer("svg", "svg:10", "image/svg+xml");
  watch("broken")();
  watch("broken");
  await answer("broken", "garbage");
  assert.deepEqual([status("svg"), status("broken")], ["unsupported", "unsupported"]);
  assert.deepEqual(held(), []);
  watch("broken");
  assert.deepEqual(asked, ["svg", "broken"]);
});
