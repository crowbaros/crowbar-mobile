const clock = { hour: "numeric", minute: "2-digit" } as const;
const day = { month: "short", day: "numeric", ...clock } as const;
const dayAndYear = { year: "numeric", ...day } as const;

/** As on the desktop: no date today, and no year this year. `at` is in seconds, `now` in milliseconds. */
export function localTime(at: number, now: number) {
  const then = new Date(at * 1000);
  const current = new Date(now);
  const sameYear = then.getFullYear() === current.getFullYear();
  const sameDay = then.toDateString() === current.toDateString();
  // Not kept, because a formatter stays in the time zone it was made in.
  const format = new Intl.DateTimeFormat(undefined, sameDay ? clock : sameYear ? day : dayAndYear);
  return format.format(then);
}
