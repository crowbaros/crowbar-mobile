import { AccessibilityInfo } from "react-native";

const UNDO_MS = 6000;
const SCREEN_READER_UNDO_MS = 30_000;

/** How long an offer such as Undo stays, which is longer with VoiceOver. */
export async function undoTime() {
  const reading = await AccessibilityInfo.isScreenReaderEnabled();
  return reading ? SCREEN_READER_UNDO_MS : UNDO_MS;
}
