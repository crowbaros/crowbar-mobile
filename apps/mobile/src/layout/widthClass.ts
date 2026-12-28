export type WidthClass = "compact" | "medium" | "expanded";

export type WorkspaceMetrics = {
  readonly width: number;
  readonly height: number;
  readonly widthClass: WidthClass;
  readonly showSidebar: boolean;
  readonly persistentSidebar: boolean;
  readonly canToggleSidebar: boolean;
  readonly sidebarWidth: number;
  readonly inspectorMode: "sheet" | "column";
  readonly inspectorWidth: number;
};

export const MEDIUM_MIN_WIDTH = 600;
export const EXPANDED_MIN_WIDTH = 840;

const MIN_DETAIL_WIDTH = 360;
const MEDIUM_SIDEBAR_IDEAL = 300;
const EXPANDED_SIDEBAR_IDEAL = 310;
const EXPANDED_INSPECTOR_IDEAL = 320;

export function classifyWidth(width: number): WidthClass {
  if (width >= EXPANDED_MIN_WIDTH) return "expanded";
  if (width >= MEDIUM_MIN_WIDTH) return "medium";
  return "compact";
}

export function deriveWorkspaceMetrics(
  width: number,
  height: number,
  inspectorOpen: boolean,
): WorkspaceMetrics {
  const safeWidth = Math.max(0, Math.round(width));
  const safeHeight = Math.max(0, Math.round(height));
  const widthClass = classifyWidth(safeWidth);

  if (widthClass === "compact") {
    return {
      width: safeWidth,
      height: safeHeight,
      widthClass,
      showSidebar: false,
      persistentSidebar: false,
      canToggleSidebar: false,
      sidebarWidth: 0,
      inspectorMode: "sheet",
      inspectorWidth: 0,
    };
  }

  if (widthClass === "medium") {
    const sidebarWidth = Math.min(
      MEDIUM_SIDEBAR_IDEAL,
      Math.max(260, Math.round(safeWidth * 0.45)),
    );
    return {
      width: safeWidth,
      height: safeHeight,
      widthClass,
      showSidebar: true,
      persistentSidebar: false,
      canToggleSidebar: true,
      sidebarWidth,
      inspectorMode: "sheet",
      inspectorWidth: 0,
    };
  }

  const maxAuxTotal = Math.max(0, safeWidth - MIN_DETAIL_WIDTH);
  const sidebarWidth = Math.min(EXPANDED_SIDEBAR_IDEAL, Math.round(safeWidth * 0.3));
  const remainingForInspector = Math.max(0, maxAuxTotal - sidebarWidth);
  const canDockInspector = remainingForInspector >= 260;
  const inspectorWidth =
    inspectorOpen && canDockInspector
      ? Math.min(EXPANDED_INSPECTOR_IDEAL, remainingForInspector)
      : 0;

  return {
    width: safeWidth,
    height: safeHeight,
    widthClass,
    showSidebar: true,
    persistentSidebar: true,
    canToggleSidebar: false,
    sidebarWidth,
    inspectorMode: canDockInspector ? "column" : "sheet",
    inspectorWidth,
  };
}
