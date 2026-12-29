/**
 * Reports only the column changes the user finished. UIKit announces a change when a gesture starts
 * and may cancel it, and it reports the changes the app asked for in the same way, sometimes late.
 */
export function createColumnChange() {
  let started: boolean | null = null;
  return {
    willChange(visible: boolean, requested: boolean) {
      started = visible === requested ? null : visible;
    },
    /** Whether the user, not the app, left the column in this state. */
    didChange(visible: boolean): boolean {
      const finished = started === visible;
      started = null;
      return finished;
    },
  };
}
