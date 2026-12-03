/** Evenly spaced x tick indices: first, last and up to `count - 2` between. */
export function xTickIndices(length: number, count: number): number[] {
  if (length <= 0) return [];
  if (length === 1) return [0];
  const steps = Math.max(1, Math.min(count, length) - 1);
  const out = new Set<number>();
  for (let step = 0; step <= steps; step += 1) {
    out.add(Math.round((step / steps) * (length - 1)));
  }
  return Array.from(out);
}
