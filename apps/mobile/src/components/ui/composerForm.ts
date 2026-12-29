/** `row` puts the chip, the text and the button on one line. `stacked` gives the text the full width above them. */
export type ComposerForm = "row" | "stacked";

export const ACTION_SIZE = 44;
/** Less room than this for the text is no better than cutting it off. */
const NARROWEST_SLOT = 88;
/** The form changes just before the text would wrap, so no line ever breaks and joins again. */
const BEFORE_WRAP = 6;
/** Going back takes this much more room, so typing at the edge does not swing between the forms. */
const TO_RETURN = 28;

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
    padding,
    breaks,
    fontScale,
  }: {
    readonly row: number;
    readonly chip: number;
    readonly text: number;
    readonly padding: number;
    /** The draft has a line break of its own. */
    readonly breaks: boolean;
    readonly fontScale: number;
  },
): ComposerForm {
  const slot = row - chip - ACTION_SIZE - padding;
  if (breaks || slot < NARROWEST_SLOT * Math.max(1, fontScale)) return "stacked";
  return text + (current === "row" ? BEFORE_WRAP : TO_RETURN) > slot ? "stacked" : "row";
}
