/* The context meter's field maths, kept apart from the component so it can be
   tested on its own (see ContextMeter.tsx for the design notes). */

export type Owner = number | null;

/* 200 dots, one per thousand: 20 across, 10 down */
export const COLS = 20;
export const ROWS = 10;
const DOTS = COLS * ROWS;

/* which kind each dot is: running totals, a dot per two-hundredth of the
   whole (a thousand tokens in the original's 200K window) */
export function ownersFor(order: number[], sizes: number[], capacity: number): Owner[] {
  const out: Owner[] = [];
  const perDot = capacity > 0 ? capacity / DOTS : 0;
  order.forEach((ci) => {
    const count = perDot > 0 ? Math.round(sizes[ci] / perDot) : 0;
    for (let j = 0; j < count && out.length < DOTS; j++) out.push(ci);
  });
  while (out.length < DOTS) out.push(null);
  return out;
}

/* the whole ripple fits inside the compact sound's squeeze: every dot
   that changes has started by RIPPLE ms, so the swap lands with the
   knock at ~280 rather than trailing on for a second after it.
   1 rather than 0 for the first, since 0 reads as "unchanged" */
const RIPPLE = 220;
export function rippleDelays(was: Owner[], now: Owner[]): number[] {
  const first = was.findIndex((o, i) => o !== now[i]);
  if (first < 0) return was.map(() => 0);
  const last = was.reduce<number>((l, o, i) => (o !== now[i] ? i : l), first);
  return was.map((o, i) =>
    o !== now[i] ? 1 + Math.round(((i - first) / (last - first || 1)) * RIPPLE) : 0
  );
}
