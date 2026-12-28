import test from "node:test";
import assert from "node:assert/strict";
import { markdownBlocks } from "../src/features/markdownBlocks.ts";

function rendered(text: string) {
  return Array.from(
    markdownBlocks(text),
    ({ marker, token }) => marker + token.content,
  );
}

test("ordered steps keep their start, delimiter and counter across nested lists", () => {
  assert.deepEqual(
    rendered(
      "3. **First**\n   - detail\n     1) nested\n     1) second\n   - note\n1. final\n\n0) zero\n1) next",
    ),
    [
      "3.  **First**",
      "•  detail",
      "1)  nested",
      "2)  second",
      "•  note",
      "4.  final",
      "0)  zero",
      "1)  next",
    ],
  );
});

test("markers belong to the first block of an item and leave code syntax intact", () => {
  assert.deepEqual(
    rendered(
      "1. Start\n\n   More text\n\n2. ```sh\n   4. code\n   ```\n\nDone",
    ),
    ["1.  Start", "More text", "2.  4. code\n", "Done"],
  );
});
