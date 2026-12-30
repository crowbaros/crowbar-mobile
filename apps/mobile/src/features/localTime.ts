const clock = { hour: "numeric", minute: "2-digit" } as const;
const day = { month: "short", day: "numeric", ...clock } as const;
const today = new Intl.DateTimeFormat(undefined, clock);
const thisYear = new Intl.DateTimeFormat(undefined, day);
const earlier = new Intl.DateTimeFormat(undefined, { year: "numeric", ...day });

/** As on the desktop: no date today, and no year this year. `at` is in seconds, `now` in milliseconds. */
export function localTime(at: number, now: number) {
  const then = new Date(at * 1000);
  const current = new Date(now);
  if (then.toDateString() === current.toDateString()) return today.format(then);
  return (then.getFullYear() === current.getFullYear() ? thisYear : earlier).format(then);
}
