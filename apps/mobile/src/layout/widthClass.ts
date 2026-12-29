export type WidthClass = "compact" | "medium" | "expanded";

/** Column widths are always positive, because UIKit reads a zero column width as a fraction. */
export type WorkspaceMetrics = {
  readonly width: number;
  readonly height: number;
  readonly widthClass: WidthClass;
  readonly showSidebar: boolean;
  readonly persistentSidebar: boolean;
  readonly canToggleSidebar: boolean;
  readonly sidebarWidth: number;
  /** What the safe area and a persistent sidebar leave, before an inspector column takes its share. */
  readonly detailWidth: number;
  readonly inspectorMode: "sheet" | "column";
  readonly inspectorWidth: number;
};

export const MEDIUM_MIN_WIDTH = 600;
export const EXPANDED_MIN_WIDTH = 840;

export const MIN_DETAIL_WIDTH = 360;
const MIN_WIDTH_FOR_HEADER_BUTTONS = 480;
const MEDIUM_SIDEBAR_IDEAL = 300;
const EXPANDED_SIDEBAR_IDEAL = 310;
const EXPANDED_INSPECTOR_IDEAL = 320;
const MIN_INSPECTOR_COLUMN_WIDTH = 260;

export function classifyWidth(width: number): WidthClass {
  if (width >= EXPANDED_MIN_WIDTH) return "expanded";
  if (width >= MEDIUM_MIN_WIDTH) return "medium";
  return "compact";
}

/**
 * Whether the detail's bar has too little room for one button per action. Beside an inspector column
 * it never has: react-native-screens subtracts both side columns twice when it sizes a bar view.
 */
export function collapsesHeaderActions(
  metrics: WorkspaceMetrics,
  inspectorColumnOpen: boolean,
): boolean {
  return inspectorColumnOpen || metrics.detailWidth < MIN_WIDTH_FOR_HEADER_BUTTONS;
}

export function deriveWorkspaceMetrics(
  width: number,
  height: number,
  horizontalInset = 0,
): WorkspaceMetrics {
  const safeWidth = Math.max(0, width);
  const safeHeight = Math.max(0, height);
  const safeInset = Math.max(0, horizontalInset);
  const usableWidth = Math.max(0, Math.floor(safeWidth - safeInset));
  const widthClass = classifyWidth(safeWidth);

  if (widthClass === "compact") {
    return {
      width: Math.floor(safeWidth),
      height: Math.floor(safeHeight),
      widthClass,
      showSidebar: false,
      persistentSidebar: false,
      canToggleSidebar: false,
      sidebarWidth: MEDIUM_SIDEBAR_IDEAL,
      detailWidth: usableWidth,
      inspectorMode: "sheet",
      inspectorWidth: EXPANDED_INSPECTOR_IDEAL,
    };
  }

  if (widthClass === "medium") {
    const sidebarWidth = Math.min(
      MEDIUM_SIDEBAR_IDEAL,
      Math.max(260, Math.floor(usableWidth * 0.45)),
    );
    return {
      width: Math.floor(safeWidth),
      height: Math.floor(safeHeight),
      widthClass,
      showSidebar: true,
      persistentSidebar: false,
      canToggleSidebar: true,
      sidebarWidth,
      detailWidth: usableWidth,
      inspectorMode: "sheet",
      inspectorWidth: EXPANDED_INSPECTOR_IDEAL,
    };
  }

  const maxAuxTotal = Math.max(0, usableWidth - MIN_DETAIL_WIDTH);
  const sidebarWidth = Math.min(
    EXPANDED_SIDEBAR_IDEAL,
    maxAuxTotal,
    Math.floor(usableWidth * 0.32),
  );
  const remainingForInspector = Math.max(0, maxAuxTotal - sidebarWidth);
  const canDockInspector = remainingForInspector >= MIN_INSPECTOR_COLUMN_WIDTH;
  const inspectorWidth = canDockInspector
    ? Math.min(EXPANDED_INSPECTOR_IDEAL, remainingForInspector)
    : EXPANDED_INSPECTOR_IDEAL;

  return {
    width: Math.floor(safeWidth),
    height: Math.floor(safeHeight),
    widthClass,
    showSidebar: true,
    persistentSidebar: true,
    canToggleSidebar: false,
    sidebarWidth,
    detailWidth: usableWidth - sidebarWidth,
    inspectorMode: canDockInspector ? "column" : "sheet",
    inspectorWidth,
  };
}
