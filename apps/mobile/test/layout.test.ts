import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyWidth,
  deriveWorkspaceMetrics,
  EXPANDED_MIN_WIDTH,
  MEDIUM_MIN_WIDTH,
} from "../src/layout/widthClass.ts";
import { activeThreadFromState } from "../src/router/state.ts";

test("width classes partition Compact, Medium, and Expanded at exact boundaries", () => {
  assert.equal(classifyWidth(0), "compact");
  assert.equal(classifyWidth(390), "compact");
  assert.equal(classifyWidth(MEDIUM_MIN_WIDTH - 1), "compact");
  assert.equal(classifyWidth(MEDIUM_MIN_WIDTH), "medium");
  assert.equal(classifyWidth(740), "medium");
  assert.equal(classifyWidth(EXPANDED_MIN_WIDTH - 1), "medium");
  assert.equal(classifyWidth(EXPANDED_MIN_WIDTH), "expanded");
  assert.equal(classifyWidth(1194), "expanded");
});

test("workspace metrics keep detail column readable and adapt sidebar/inspector placement", () => {
  const compact = deriveWorkspaceMetrics(390, 844, true);
  assert.equal(compact.widthClass, "compact");
  assert.equal(compact.showSidebar, false);
  assert.equal(compact.persistentSidebar, false);
  assert.equal(compact.canToggleSidebar, false);
  assert.equal(compact.inspectorMode, "sheet");
  assert.equal(compact.inspectorWidth, 0);

  const medium = deriveWorkspaceMetrics(700, 820, true);
  assert.equal(medium.widthClass, "medium");
  assert.equal(medium.showSidebar, true);
  assert.equal(medium.persistentSidebar, false);
  assert.equal(medium.canToggleSidebar, true);
  assert.equal(medium.inspectorMode, "sheet");
  assert.ok(medium.sidebarWidth >= 260 && medium.sidebarWidth <= 300);

  const narrowExpanded = deriveWorkspaceMetrics(844, 390, true);
  assert.equal(narrowExpanded.widthClass, "expanded");
  assert.equal(narrowExpanded.persistentSidebar, true);
  assert.equal(narrowExpanded.canToggleSidebar, false);
  assert.equal(narrowExpanded.inspectorMode, "sheet");
  assert.ok(narrowExpanded.width - narrowExpanded.sidebarWidth >= 360);

  const wideExpanded = deriveWorkspaceMetrics(1194, 834, true);
  assert.equal(wideExpanded.widthClass, "expanded");
  assert.equal(wideExpanded.persistentSidebar, true);
  assert.equal(wideExpanded.inspectorMode, "column");
  assert.ok(wideExpanded.inspectorWidth >= 260 && wideExpanded.inspectorWidth <= 320);
  assert.ok(wideExpanded.width - wideExpanded.sidebarWidth - wideExpanded.inspectorWidth >= 360);

  const wideExpandedClosed = deriveWorkspaceMetrics(1194, 834, false);
  assert.equal(wideExpandedClosed.inspectorMode, "column");
  assert.equal(wideExpandedClosed.inspectorWidth, 0);
});

test("activeThreadFromState extracts the topmost Thread id across nested modals", () => {
  assert.equal(activeThreadFromState(undefined), null);
  assert.equal(activeThreadFromState({ routes: [{ name: "Threads" }] }), null);
  assert.equal(
    activeThreadFromState({
      routes: [{ name: "Threads" }, { name: "Thread", params: { id: "t-1" } }],
    }),
    "t-1",
  );
  assert.equal(
    activeThreadFromState({
      routes: [
        { name: "Threads" },
        { name: "Thread", params: { id: "t-1" } },
        { name: "Options", params: { id: "t-1" } },
      ],
    }),
    "t-1",
  );
  assert.equal(
    activeThreadFromState({
      routes: [{ name: "Threads" }, { name: "Thread", params: { id: "" } }],
    }),
    null,
  );
});
