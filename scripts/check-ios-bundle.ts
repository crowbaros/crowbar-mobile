import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";

type SourceMap = { sources: string[] } | { sections: { map: SourceMap }[] };

function files(map: SourceMap): string[] {
  if ("sources" in map) return map.sources;
  return map.sections.flatMap((section) => files(section.map));
}

const maps = globSync("apps/mobile/dist/_expo/static/js/ios/*.hbc.map");
const sources = maps.flatMap((file) =>
  files(JSON.parse(readFileSync(file, "utf8"))),
);
assert.ok(
  sources.some((name) => name.endsWith("/src/native/auth.ts")),
  "Expected the production iOS bundle with native pairing",
);
assert.deepEqual(
  sources.filter((name) => name.includes("/apps/mobile/src/preview/")),
  [],
  "The production bundle includes preview code",
);
