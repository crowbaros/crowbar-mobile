/**
 * Reports only the sidebar changes a swipe or an outside tap finished. UIKit announces a change when
 * the gesture starts and may cancel it, and it also announces the changes the app asked for.
 */
export function createSidebarSwipe() {
  let started: boolean | null = null;
  return {
    willChange(visible: boolean, requested: boolean) {
      started = visible === requested ? null : visible;
    },
    /** Whether the user, not the app, left the sidebar in this state. */
    didChange(visible: boolean): boolean {
      const finished = started === visible;
      started = null;
      return finished;
    },
  };
}
