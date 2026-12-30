// Bidi controls can make a file name or code read in another order than it has. Other controls and the line separators
// are invisible, or would break a line that is drawn as one. Tabs are left to the caller.
// oxlint-disable-next-line no-control-regex -- control characters are what this looks for
const HIDDEN = /[\p{Bidi_Control}\u0000-\u0008\u000a-\u001f\u007f-\u009f\u2028\u2029]/gu;

/** For the eye and VoiceOver only. Requests and Copy need the text as it is. */
export function visibleText(text: string) {
  return text.replace(HIDDEN, "\ufffd");
}

/** A path as it is shown. */
export function splitPath(path: string) {
  const at = path.lastIndexOf("/") + 1;
  return {
    name: visibleText(path.slice(at)),
    folder: visibleText(path.slice(0, Math.max(0, at - 1))),
  };
}
