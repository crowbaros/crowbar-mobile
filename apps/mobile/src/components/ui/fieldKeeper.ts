import type { ComponentRef } from "react";
import type { ScrollView, View } from "react-native";
import { spacing } from "../../design/tokens";

type Scroller = Pick<ComponentRef<typeof ScrollView>, "getInnerViewRef" | "scrollTo">;
type Placed = Pick<ComponentRef<typeof View>, "measureLayout">;

/**
 * Keeps in view the field that has the keyboard or had it last, or an error that came after it. Once
 * the reader has scrolled, only a card that gets smaller brings it back, if half of it was in view.
 */
export function createFieldKeeper(focused: () => unknown) {
  let scroller: Scroller | null = null;
  /** The last to have the keyboard. */
  let field: Placed | null = null;
  let kept: Placed | null = null;
  let error: Placed | null = null;
  let failed = false;
  let offset = 0;
  let viewport = 0;
  let content = 0;
  /** Where the card is scrolling by itself, which a moving keyboard can cut short. */
  let aim: number | null = null;
  /** Something else has scrolled since: a finger, its momentum or VoiceOver. */
  let moved = false;
  /**
   * The viewport in which the field was last whole during the drag under way, or the first one. The
   * drag lasts until the card is at rest.
   */
  let dragged: number | null = null;
  let finger = false;

  /** Asked each time: a field that goes while it has the keyboard never reports that it lost it. */
  function editing() {
    return field !== null && focused() === field;
  }

  function measure(then: (top: number, bottom: number) => void) {
    const inner = scroller?.getInnerViewRef();
    const view = editing() ? field : kept;
    if (view && inner) view.measureLayout(inner, (_x, y, _width, height) => then(y, y + height));
  }

  function go(to: number, animated: boolean) {
    const y = Math.max(0, Math.min(to, content - viewport));
    // Nothing would report that it arrived.
    if (Math.abs(y - (aim ?? offset)) <= 1) return;
    aim = y;
    scroller?.scrollTo({ y, animated });
  }

  /** UIKit leaves the text where it was, which can be past its end once the card grows. */
  function goBackToEnd(animated: boolean) {
    const end = Math.max(0, content - viewport);
    if (dragged === null && (aim ?? offset) > end) go(end, animated);
  }

  /** `before` is the viewport in which the reader last saw the card. */
  function reveal(before = viewport, animated = editing()) {
    if (dragged !== null) return;
    measure((top, bottom) => {
      // What it scrolls to by itself is reported late.
      const at = aim ?? offset;
      if (moved && !editing()) {
        const height = bottom - top;
        const seen = Math.min(bottom, at + before) - Math.max(top, at);
        if (viewport >= before || height > viewport || seen < height / 2) return;
      }
      const end = Math.max(bottom, Math.min(content, bottom + spacing.md));
      if (top >= at - 1 && end <= at + viewport + 1) return;
      moved = false;
      // While writing, what is asked above the field matters too. Later, the least movement does.
      go(top < at && !editing() ? top : Math.min(top, end - viewport), animated);
    });
  }

  return {
    attach(view: Scroller | null) {
      scroller = view;
    },
    settled() {
      // What was cut short stays where it is, so this looks again.
      aim = null;
      reveal();
    },
    attachError(view: Placed | null) {
      error = view;
      failed = view !== null;
    },
    grew(height: number) {
      content = height;
      // UIKit knew the size before and went no further than this.
      if (aim !== null) aim = Math.max(0, Math.min(aim, content - viewport));
      if (aim !== null && Math.abs(aim - offset) <= 1) aim = null;
      if (failed) {
        kept = error;
        moved = false;
        go(content, false);
      } else reveal();
      failed = false;
    },
    focus(input?: Placed | null) {
      if (!input) return;
      field = input;
      kept = input;
      moved = false;
      dragged = null;
      finger = false;
      reveal();
    },
    scrolled(to: number) {
      if (aim !== null) {
        if (Math.abs(to - aim) <= 1) aim = null;
      } else if (Math.abs(to - offset) > 1) {
        // UIKit scrolls to the caret by itself, but never past the field.
        if (!editing()) moved = true;
        else measure((top, bottom) => (moved ||= bottom <= to || top >= to + viewport));
      }
      offset = to;
    },
    dragStarted() {
      dragged = viewport;
      finger = true;
      aim = null;
      moved = true;
    },
    lifted() {
      finger = false;
    },
    /** The card's own scrolls report their end here too, late and even under a finger. */
    rested(to: number) {
      if (finger || dragged === null) return;
      const before = dragged;
      dragged = null;
      aim = null;
      offset = to;
      if (!editing()) reveal(before, true);
      goBackToEnd(true);
    },
    resized(height: number) {
      const before = viewport;
      viewport = height;
      goBackToEnd(false);
      // What still shows after the card got smaller is the reader's to scroll away.
      if (dragged !== null)
        measure((top, bottom) => {
          if (top >= offset - 1 && bottom <= offset + height + 1) dragged = height;
        });
      reveal(before);
    },
  };
}
