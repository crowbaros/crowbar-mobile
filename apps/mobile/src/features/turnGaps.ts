/** The host has no turns from `from` up to `to` that are not here. Without `to`, up to the newest. */
export type Read = { readonly from: string; readonly to?: string };

/** Turns the host has between two that are here. */
export type Gap = {
  readonly key: string;
  readonly lower: string;
  readonly upper: string;
  readonly missing: number;
};

export function turnAfter(turn: string, count: number) {
  return String(BigInt(turn) + BigInt(count));
}

/** The host numbers the turns of a thread one after another, so what is missing shows in the numbers. */
export function transcriptRows(ids: readonly string[], reads: readonly Read[]) {
  const complete = (from: bigint, to: bigint) =>
    reads.some(
      (read) => BigInt(read.from) <= from && (read.to === undefined || BigInt(read.to) >= to),
    );
  const rows: string[] = [];
  const gaps = new Map<string, Gap>();
  for (const [i, upper] of ids.entries()) {
    const lower = ids[i - 1];
    const missing = lower === undefined ? 0n : BigInt(upper) - BigInt(lower) - 1n;
    if (lower !== undefined && missing > 0n && !complete(BigInt(lower) + 1n, BigInt(upper))) {
      const key = "gap:" + lower;
      rows.push(key);
      gaps.set(key, { key, lower, upper, missing: Number(missing) });
    }
    rows.push(upper);
  }
  const [first] = ids;
  const whole = first === undefined || BigInt(first) <= 1n || complete(0n, BigInt(first));
  return { rows, gaps, older: whole ? undefined : first };
}
