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
  const held = new Set<string>();
  let peak = 0;
  const cache = new ImageCache<string>(
    (request: Request) => {
      assert.ok(request.type === "read_image");
      const { image } = request;
      asked.push(image);
      return new Promise((resolve, reject) => {
        pending.set(image, { resolve, reject });
        peak = Math.max(peak, pending.size);
      });
    },
    {
      // Sample data is "<name>:<bytes>", or anything else for bytes that are no image.
      open: async (data) => {
        const [name, bytes] = data.split(":");
        if (!bytes) return null;
        held.add(name);
        return { image: name, bytes: Number(bytes) };
      },
      release: (image) => void held.delete(image),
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
    held,
    peak: () => peak,
    status: (image: string) => cache.getState("t", image).status,
    watch: (image: string, listener = () => {}) => cache.watch("t", image, listener),
    answer: (image: string, data = `${image}:40`, mime_type = "image/png") =>
      settle(image, (reply) =>
        reply.resolve({ type: "image", cursor, mime_type, data_base64: data }),
      ),
    fail: (image: string) => settle(image, (reply) => reply.reject(new Error("no"))),
  };
}

test("callers share one request, few run at once, and an image scrolled past is never asked for", async () => {
  const { cache, asked, peak, status, watch, answer } = setup();
  let seen = 0;
  watch("a", () => seen++);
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

test("memory stays bounded by dropping the least recently shown image, never one on screen", async () => {
  const { cache, held, status, watch, answer } = setup();
  cache.connect();
  const stops = new Map<string, () => void>();
  for (const image of ["a", "b", "c"]) {
    stops.set(image, watch(image));
    await answer(image);
  }
  assert.deepEqual([...held], ["a", "b", "c"], "all three are on screen, so they stay over budget");
  stops.get("b")!();
  assert.deepEqual([...held], ["a", "c"]);
  stops.get("a")!();
  stops.get("c")!();
  watch("a")();
  watch("d");
  await answer("d");
  assert.deepEqual([...held], ["a", "d"], "a was shown after c");
  cache.trim();
  assert.deepEqual([...held], ["d"]);
  assert.equal(status("a"), "loading");
});

test("a dropped connection asks again once live, while a refused image waits for a retry", async () => {
  const { cache, asked, status, watch, answer, fail } = setup();
  cache.connect();
  watch("a");
  cache.disconnect();
  assert.equal(status("a"), "offline");
  cache.connect();
  assert.equal(status("a"), "loading");
  await fail("a");
  assert.equal(status("a"), "loading", "the reply that died with the old connection is no failure");
  assert.deepEqual(asked, ["a", "a"]);
  await fail("a");
  assert.equal(status("a"), "failed");
  assert.equal(asked.length, 2);
  cache.retry("t", "a");
  await answer("a");
  assert.equal(status("a"), "ready");
  cache.disconnect();
  assert.equal(status("a"), "ready", "a loaded image stays while offline");
});

test("clearing frees every image and a late reply cannot bring one back", async () => {
  const { cache, held, status, watch, answer } = setup();
  cache.connect();
  watch("a");
  await answer("a");
  watch("b");
  cache.disconnect();
  cache.clear();
  assert.deepEqual([...held], []);
  assert.equal(status("a"), "offline");
  await answer("b");
  assert.deepEqual([...held], []);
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
  assert.deepEqual([...held], []);
  watch("broken");
  assert.deepEqual(asked, ["svg", "broken"]);
});
