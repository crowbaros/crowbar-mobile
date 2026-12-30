/** `row` puts the chip, the text and the button on one line. `stacked` gives the text the full width above them. */
export type ComposerForm = "row" | "stacked";

export const ACTION_SIZE = 44;
/** Less room than this for the text is no better than cutting it off. */
const NARROWEST_SLOT = 84;
/** Room for one more wide letter, so the form changes before the text wraps and not after. */
const BEFORE_WRAP = 16;
/** Going back takes this much more room, so typing at the edge does not swing between the forms. */
const TO_RETURN = 40;
/** Longer drafts never fit beside the chip, so there is no need to lay one out to know. */
const LONGEST_ROW = 200;
/** Everything UIKit starts a new line at. */
export const LINE_BREAK = /\r\n|[\n\f\r\u0085\u2028\u2029]/;

/** Whether a draft needs the full width however wide the row is, which is known before it is laid out. */
export function alwaysStacked(draft: string): boolean {
  return draft.length > LONGEST_ROW || LINE_BREAK.test(draft);
}

/**
 * `text` is as wide as the draft, or the placeholder without one, would be on a single line. It and
 * `chip` do not depend on the current form, so a change can never undo its own reason.
 */
export function composerForm(
  current: ComposerForm,
  {
    row,
    chip,
    text,
    empty,
    padding,
    fontScale,
  }: {
    readonly row: number;
    readonly chip: number;
    readonly text: number;
    /** `text` is the placeholder, which never grows, so it only has to fit. */
    readonly empty: boolean;
    readonly padding: number;
    readonly fontScale: number;
  },
): ComposerForm {
  const slot = row - chip - ACTION_SIZE - padding;
  const scale = Math.max(1, fontScale);
  if (slot < NARROWEST_SLOT * scale) return "stacked";
  if (empty) return text > slot ? "stacked" : "row";
  return text + (current === "row" ? BEFORE_WRAP : TO_RETURN) * scale > slot ? "stacked" : "row";
}

/**
 * What gives way where a keyboard and large text leave little room, from first to last: the hint,
 * since the chip may be the only way to do what it says, the chip (`compact`), then the tray. One
 * line then counts what a tap would send. The text and the button never go. All sizes are heights.
 */
export function formInRoom(
  form: ComposerForm,
  {
    room,
    line,
    toolbar,
    hint,
    tray,
    count,
  }: {
    readonly room: number;
    readonly line: number;
    readonly toolbar: number;
    readonly hint: number;
    /** 0 when nothing is attached. */
    readonly tray: number;
    readonly count: number;
  },
): {
  readonly shown: ComposerForm | "compact";
  readonly hinted: boolean;
  readonly trayed: boolean;
  readonly counted: boolean;
} {
  const needed = toolbar + (form === "stacked" ? line : 0) + tray;
  if (needed > room) {
    const trayed = tray > 0 && line + tray <= room;
    const counted = tray > 0 && !trayed && line + count <= room;
    return { shown: "compact", hinted: false, trayed, counted };
  }
  return {
    shown: form,
    hinted: hint > 0 && hint + needed <= room,
    trayed: tray > 0,
    counted: false,
  };
}
