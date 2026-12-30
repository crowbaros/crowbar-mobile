import { strict as assert } from "node:assert";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = createRequire(import.meta.url).resolve("expo/bin/cli");

test("both build variants isolate their app identity, signing and pairing scheme, with dev network inspection disabled", () => {
  const identifiers = new Set<string>();
  for (const release of [false, true]) {
    for (const personal of [false, true]) {
      const env = {
        ...process.env,
        APP_VARIANT: release ? "production" : "development",
        PERSONAL_TEAM: personal ? "1" : "0",
        APPLE_TEAM_ID: "TEAMEXAMPLE",
        PERSONAL_TEAM_ID: "PERSONALEX",
        BUNDLE_ID: "org.example.companion",
      };
      const raw = execFileSync(process.execPath, [cli, "config", "--type", "public", "--json"], {
        cwd: root,
        encoding: "utf8",
        env,
      });
      const config = JSON.parse(raw);
      assert.equal(config.name, release ? "Crowbar" : "Crowbar Dev");
      assert.equal(config.scheme, release ? "crowbar" : "crowbar-dev");
      assert.equal(config.ios.appleTeamId, personal ? env.PERSONAL_TEAM_ID : env.APPLE_TEAM_ID);
      identifiers.add(config.ios.bundleIdentifier);
      const properties = config.plugins.find(
        (plugin: unknown[]) => plugin[0] === "expo-build-properties",
      )[1];
      assert.equal(properties.ios.networkInspector, false);
      assert.equal(properties.android.networkInspector, false);
    }
  }
  assert.equal(identifiers.size, 4);
});

test("no two modules have paths that differ only by case, which a Mac can't tell apart", () => {
  const listed = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "apps", "packages"],
    { cwd: fileURLToPath(new URL("../../..", import.meta.url)), encoding: "utf8" },
  );
  const modules = listed.split("\n").filter((path) => /\.[cm]?[jt]sx?$/.test(path));
  assert.ok(modules.length > 100);
  // An import has no extension, so `Name.tsx` and `name.ts` are the same to it.
  const byImport = modules.map((path) => path.replace(/\.\w+$/, "").toLowerCase());
  assert.deepEqual(
    modules.filter((_, i) => byImport.indexOf(byImport[i]!) !== byImport.lastIndexOf(byImport[i]!)),
    [],
  );
});
