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
  let decoding = 0;
  let decoder = Promise.resolve();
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
        decoding++;
        await decoder;
        decoding--;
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
    await flush();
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
    decoding: () => decoding,
    /** Decoding waits until the result is called. */
    holdDecoder: () => {
      let release = () => {};
      decoder = new Promise((resolve) => (release = resolve));
      return async () => {
        release();
        await flush();
      };
    },
    status: (image: string) => cache.getState("t", image).status,
    original: (image: string) => {
      const state = cache.getState("t", image);
      assert.ok(state.status === "ready");
      return state.original;
    },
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
  assert.equal(cache.getState("t", "e"), cache.getState("t", "e"), "or React renders for ever");
  cache.connect();
  await flush();
  assert.deepEqual(asked, ["d", "c"], "the newest rows come first");
  stops[1]();
  await answer("d");
  await answer("a");
  assert.equal(seen, 1);
  assert.deepEqual(asked, ["d", "c", "a"]);
  assert.equal(status("a"), "ready");
  assert.equal(peak(), 2);
  watch("a");
  await flush();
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

test("the page open full screen loads before its neighbours, the page just left, and any row", async () => {
  const { cache, asked, watch, answer } = setup();
  cache.connect();
  for (const image of ["1", "2", "3", "4", "5", "6", "7", "8"]) watch(image, { group: "turn" });
  await flush();
  const show = (...images: string[]) => {
    const group = {};
    return images.map((image) => watch(image, { group, original: true }));
  };
  const left = show("6", "7", "5");
  show("7", "8", "6");
  for (const stop of left) stop();
  watch("new", { group: "newer turn" });
  for (const image of ["1", "2", "7", "8", "6", "new", "3", "4", "5"]) await answer(image);
  assert.deepEqual(asked, ["1", "2", "7", "8", "6", "new", "3", "4", "5"]);
});

test("a request nobody needs any more gives up its place to one that is waited for", async () => {
  const { cache, asked, signals, held, status, watch, late, answer } = setup();
  cache.connect();
  const group = {};
  const left = ["a", "b"].map((image) => watch(image, { group }));
  await flush();
  const hung = late("a");
  watch("c");
  await flush();
  assert.deepEqual(asked, ["a", "b"], "watched requests are left alone");
  left[0]();
  await flush();
  assert.deepEqual([asked.at(-1), signals[0].aborted, signals[1].aborted], ["c", true, false]);
  watch("a");
  left[1]();
  await flush();
  assert.deepEqual(asked, ["a", "b", "c", "a"]);
  await hung("old:40");
  assert.deepEqual([status("a"), held()], ["loading", []], "a late reply changes nothing");
  await answer("a");
  assert.equal(status("a"), "ready");
});

test("a listener that drops the connection does not let more requests run at once", async () => {
  const { cache, peak, watch, answer } = setup();
  let drop = true;
  cache.watch("t", "a", () => {
    if (!drop) return;
    drop = false;
    cache.disconnect();
    cache.connect();
  });
  cache.connect();
  await answer("a");
  for (const image of ["b", "c", "d", "e"]) watch(image);
  await flush();
  assert.equal(peak(), 2);
});

test("a listener that reconnects while others are still being told leaves no image offline", async () => {
  const { cache, status, watch } = setup();
  let reconnect = true;
  cache.watch("t", "a", () => {
    if (!reconnect) return;
    reconnect = false;
    cache.connect();
  });
  for (const image of ["b", "c"]) watch(image);
  cache.connect();
  cache.disconnect();
  assert.deepEqual(["a", "b", "c"].map(status), ["loading", "loading", "loading"]);
});

test("paging past images never queues more of them for the decoder than may load at once", async () => {
  const { cache, asked, held, status, watch, answer, decoding, holdDecoder } = setup();
  const release = holdDecoder();
  cache.connect();
  for (const image of ["a", "b"]) {
    const leave = watch(image, { original: true });
    await answer(image);
    leave();
  }
  watch("c", { original: true });
  await flush();
  assert.deepEqual([decoding(), asked], [2, ["a", "b"]]);
  cache.clear();
  await flush();
  assert.deepEqual(asked, ["a", "b"], "what was given up still holds the decoder");
  await release();
  assert.deepEqual([asked, held()], [["a", "b", "c"], []]);
  await answer("c");
  assert.equal(status("c"), "ready");
});

test("a thread that is left asks for none of its images on the way out", async () => {
  const { cache, asked, watch } = setup();
  cache.connect();
  const rows = ["a", "b", "c", "d", "e"].map((image) => watch(image));
  await flush();
  for (const stop of rows) stop();
  watch("next");
  await flush();
  assert.deepEqual(asked, ["e", "d", "next"]);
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
  await flush();
  assert.equal(asked.length, 3, "an inline image does not ask for its original again");

  const close = watch("b", { original: true });
  await flush();
  assert.deepEqual([asked.at(-1), status("b")], ["b", "ready"], "the thumbnail stays up meanwhile");
  await answer("b");
  cache.trim();
  assert.deepEqual([held(), originals()], [["c3", "b4"], ["b4"]], "what is open full screen stays");
  close();
  cache.trim();
  assert.deepEqual([held(), originals()], [["c3", "b4"], []]);

  watch("d");
  await answer("d", "d:80");
  const leave = watch("e");
  await flush();
  leave();
  await answer("e", "e:80");
  assert.deepEqual(originals(), ["d5"], "a mounted row's original outlives one nobody watches");

  const pass = watch("f");
  await flush();
  pass();
  cache.trim();
  await answer("f");
  assert.ok(
    !held().some((image) => image.startsWith("f")),
    "nor does what nobody waits for arrive",
  );
});

test("an original that cannot be loaded again leaves the thumbnail and says so until it is retried", async () => {
  const { cache, asked, held, original, watch, answer, fail } = setup();
  cache.connect();
  watch("a");
  await answer("a");
  cache.trim();
  watch("a", { original: true });
  assert.equal(original("a"), "loading");
  await fail("a");
  assert.deepEqual([original("a"), asked.length], ["failed", 2]);
  cache.retry("t", "a");
  assert.equal(original("a"), "loading");
  await answer("a", "garbage");
  assert.deepEqual([original("a"), held()], ["failed", ["a1"]]);
  cache.disconnect();
  watch("a", { original: true });
  assert.equal(original("a"), "offline");
  cache.connect();
  await answer("a");
  assert.deepEqual([original("a"), held()], ["ready", ["a2"]]);
});

test("a dropped connection gives up its requests, even ones that never settle, and asks again once live", async () => {
  const { cache, asked, signals, held, status, watch, answer, late } = setup();
  cache.connect();
  watch("a");
  watch("b");
  await flush();
  const hung = late("a");
  cache.disconnect();
  assert.deepEqual([status("a"), signals[0].aborted], ["offline", true]);
  cache.connect();
  assert.equal(status("a"), "loading");
  await flush();
  assert.deepEqual(asked, ["b", "a", "b", "a"]);
  await answer("b");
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
  await flush();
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
  await flush();
  assert.deepEqual(asked, ["svg", "broken"]);
});
