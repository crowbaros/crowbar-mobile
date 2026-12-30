import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import ts from "typescript";

type SourceMap = { sources: string[] } | { sections: { map: SourceMap }[] };

const PREVIEW = "apps/mobile/src/preview/";
/** Shorter ones could be in the app or a library by chance. */
const TELLING_LENGTH = 24;

function files(map: SourceMap): string[] {
  if ("sources" in map) return map.sources;
  return map.sections.flatMap((section) => files(section.map));
}

/** Only ASCII, because Hermes stores all other strings in another encoding. */
function tellingStrings(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) found.push(node.text);
    if (ts.isJsxText(node)) found.push(node.text.trim().replace(/\s*\n\s*/g, " "));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest));
  return found.filter((text) => text.length >= TELLING_LENGTH && /^[\n -~]+$/.test(text));
}

const bundles = globSync("apps/mobile/dist/_expo/static/js/ios/*.hbc");
const sources = bundles.flatMap((file) => files(JSON.parse(readFileSync(`${file}.map`, "utf8"))));
assert.ok(
  sources.some((name) => name.endsWith("/src/native/auth.ts")),
  "Expected the production iOS bundle with native pairing",
);
assert.deepEqual(
  sources.filter((name) => name.includes(`/${PREVIEW}`)),
  [],
  "The production bundle includes preview code",
);

// The map names whole modules. The samples' own words also show what came in any other way.
const isBundled = (text: string) => bundles.some((file) => readFileSync(file).includes(text));
const shipped = globSync(["apps/mobile/src/**/*.{ts,tsx}", "packages/*/src/**/*.ts"])
  .filter((file) => !file.startsWith(PREVIEW))
  .flatMap(tellingStrings);
assert.ok(shipped.some(isBundled), "Expected to find the app's own strings in the bundle");
const samples = globSync(`${PREVIEW}*.{ts,tsx}`).map((file) => ({
  file,
  strings: tellingStrings(file).filter((text) => !shipped.some((own) => own.includes(text))),
}));
assert.ok(
  samples.some(({ strings }) => strings.length > 0),
  `Expected sample strings in ${PREVIEW}`,
);
assert.deepEqual(
  samples.flatMap(({ file, strings }) =>
    strings.filter(isBundled).map((text) => `${file}: ${text.slice(0, 80)}`),
  ),
  [],
  "The production bundle includes sample text",
);
const count = samples.reduce((sum, { strings }) => sum + strings.length, 0);
console.log(`No preview code: none of ${samples.length} modules, none of ${count} sample strings.`);
