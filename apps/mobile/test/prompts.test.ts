import assert from "node:assert/strict";
import test from "node:test";
import { promptAccess } from "../src/features/promptAccess";

test("a private request stays mounted but cannot be answered during interruptions", () => {
  const scopes = ["lever:secrets"];
  for (const transport of ["offline", "connecting", "online"] as const) {
    assert.equal(promptAccess("secret", scopes, transport, false), "paused");
    assert.equal(
      promptAccess("secret", ["lever:operate"], transport, true),
      "denied",
    );
  }
  assert.equal(promptAccess("secret", scopes, "online", true), "enabled");
  for (const transport of ["revoked", "unsupported"] as const)
    assert.equal(promptAccess("secret", scopes, transport, false), "denied");
  for (const type of ["permission", "questions"] as const) {
    assert.equal(promptAccess(type, scopes, "online", true), "denied");
    assert.equal(
      promptAccess(type, ["lever:operate"], "online", true),
      "enabled",
    );
  }
});
