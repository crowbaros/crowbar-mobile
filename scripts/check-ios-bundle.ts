import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import ts from "typescript";

type SourceMap = { sources: string[] } | { sections: { map: SourceMap }[] };

const PREVIEW = "apps/mobile/src/preview/";
/** Shorter ones could be in the app or a library by chance. */
const TELLING_LENGTH = 24;
/**
 * The app's own words, which the Component Catalog shows as well. Add one only after a look at where
 * the app says it. Anything else that the samples say must not be in the bundle, wherever it came from.
 */
const SHARED = [
  "Approve or cancel this request on your CrowbarOS machine.",
  "Connect to load this diff.",
  "Draft saved on this device",
  "Never enter your CrowbarOS login or administrator password.",
  "This compares the start and end of the turn.",
];

function files(map: SourceMap): string[] {
  if ("sources" in map) return map.sources;
  return map.sections.flatMap((section) => files(section.map));
}

/** Only ASCII, because Hermes stores all other strings in another encoding. */
function tellingStrings(file: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    // Their only strings are paths.
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) found.push(node.text);
    if (ts.isJsxText(node)) found.push(node.text.trim().replace(/\s*\n\s*/g, " "));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest));
  return found.filter((text) => text.length >= TELLING_LENGTH && /^[\n -~]+$/.test(text));
}

const paths = globSync("apps/mobile/dist/_expo/static/js/ios/*.hbc");
const sources = paths.flatMap((file) => files(JSON.parse(readFileSync(`${file}.map`, "utf8"))));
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
const bundles = paths.map((file) => readFileSync(file));
const modules = globSync(`${PREVIEW}**/*.{ts,tsx}`);
const samples = modules.flatMap((file) => tellingStrings(file).map((text) => ({ file, text })));
const bundled = samples.filter(({ text }) => bundles.some((bundle) => bundle.includes(text)));
// Finding them also shows that the search works.
assert.deepEqual(
  SHARED.filter((text) => !bundled.some((sample) => sample.text === text)),
  [],
  "These are no longer both in the app and in the samples, so take them off the list",
);
assert.deepEqual(
  bundled
    .filter(({ text }) => !SHARED.includes(text))
    .map(({ file, text }) => `${file}: ${text.slice(0, 80)}`),
  [],
  "The production bundle includes sample text",
);
console.log(
  `No preview code: none of ${modules.length} modules, and of ${samples.length} sample strings only the ${SHARED.length} that the app says itself.`,
);
