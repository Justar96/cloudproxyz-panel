import { useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { prefersReducedMotion } from '@/hooks/motion';
import { COLS, ROWS, ownersFor, rippleDelays } from './field';
import styles from './ContextMeter.module.scss';

/* Ported from Bencho's "Context meter" (MIT, bencho.dev/licence). The demo's fixed kinds and
   200K window became props so any part-of-a-whole reading can drive it; framer-motion became
   `motion/react`, the same library under its current name, already a dependency here. */

/* ══ Context meter ════════════════════════════════════════
   A model's context window as a field of dots, one per thousand
   tokens. Each kind of content fills its own band, column by column,
   in its own strength of ink, and the empty room is a faint grid.
   Point at a chip, or at any dot, and that kind lights while the rest
   fall back, and the big number rolls to its share. Compact folds the
   conversation down: its dots go out in a ripple from the far end,
   the bands after it close up, and the count rolls down with them.

   ── EVERY DOT IS AN INDEX ───────────────────────────────
   Dot i belongs to whichever kind's running total it falls inside,
   so a dot never moves: compacting changes which kind each index
   belongs to, and the colour change is the animation. A delay that
   grows along the indices that changed makes it a ripple rather
   than a cut.

   ── THE FIGURE POPS IN ──────────────────────────────────
   The Price flow block's number pop-in, recycled: a digit that
   changes rises a hair out of a 2px blur and lands a touch past
   its mark, left to right 70ms apart — from below when the figure
   grows, from above when it shrinks. Every digit is keyed by its
   place and its value, so one that did not change never moves. */

export type MeterKind = {
  id: string;
  name: string;
  value: number;
  /** Any CSS colour; omitted, the kind takes the next hue of the meter's palette. */
  color?: string;
};
export type MeterStyle = 'Field' | 'Bar';

/* 200 dots, one per thousand: 20 across, 10 down, each an exact
   11 by 11 on a 3px gap, so every one is the same true square
   (COLS and ROWS live in ./field beside the owner maths) */
const DOT_W = 11;
const DOT_H = 11;
const GAP = 3;
/** The palette has five hues; a sixth kind starts the ramp again. */
const PALETTE_SIZE = 5;

const defaultFormat = (value: number) => value.toLocaleString();

function Roll({ text, up, still }: { text: string; up: boolean; still: boolean }) {
  const chars = text.split('');
  /* places counted from the right, so a new leading digit does not
     shift the keys of the ones already there */
  return (
    <span className={styles.roll} aria-hidden="true">
      {chars.map((c, i) => {
        const place = chars.length - 1 - i;
        if (!/[0-9]/.test(c)) {
          return (
            <span key={`s${place}`} className={styles.sym}>
              {c}
            </span>
          );
        }
        return (
          <span key={`p${place}`} className={styles.wheel}>
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span
                key={c}
                className={styles.digit}
                initial={
                  still
                    ? { opacity: 0 }
                    : { y: up ? '0.18em' : '-0.18em', opacity: 0, filter: 'blur(2px)' }
                }
                animate={{ y: '0em', opacity: 1, filter: 'blur(0px)' }}
                exit={{
                  opacity: 0,
                  filter: still ? 'blur(0px)' : 'blur(2px)',
                  transition: { duration: still ? 0 : 0.16 },
                }}
                transition={
                  still
                    ? { duration: 0 }
                    : { duration: 0.5, ease: [0.34, 1.45, 0.64, 1], delay: i * 0.07 }
                }
              >
                {c}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}

/* biggest first, as it stands before compacting: the order of the
   field, the bar and the chips alike. Fixed, so Compact shrinks the
   chat in place rather than reshuffling the bands */
const orderFor = (sizes: number[]) => sizes.map((_, i) => i).sort((a, b) => sizes[b] - sizes[a]);

/* the bar's corners: OUTER at its two ends, INNER where pieces meet */
const CORNERS = { card: { outer: 6, inner: 2 }, inline: { outer: 4, inner: 1.5 } } as const;
const corners = (first: boolean, last: boolean, outer: number, inner: number) => ({
  borderTopLeftRadius: first ? outer : inner,
  borderBottomLeftRadius: first ? outer : inner,
  borderTopRightRadius: last ? outer : inner,
  borderBottomRightRadius: last ? outer : inner,
});

export interface ContextMeterProps {
  title: ReactNode;
  kinds: MeterKind[];
  /** The whole the kinds share; defaults to their sum, which leaves no room. */
  capacity?: number;
  /* a field of dots, or one stacked bar */
  style?: MeterStyle;
  /* the five hues, or strengths of the ink */
  colour?: 'Colour' | 'Mono';
  /** card: Bencho's own slab. inline: no slab, full width, sized to sit inside another card. */
  variant?: 'card' | 'inline';
  format?: (value: number) => string;
  /** The words beside the figure while no kind is lit, e.g. "of 200K". */
  caption?: ReactNode;
  /** The one action in the head, as Compact is in the original. Pressing it plays the squeeze. */
  action?: { label: string; quiet?: boolean; onClick: () => void };
  /** Announce figure changes; off for meters that refresh by themselves. */
  announce?: boolean;
  className?: string;
}

export function ContextMeter({
  title,
  kinds,
  capacity,
  style = 'Bar',
  colour = 'Colour',
  variant = 'card',
  format = defaultFormat,
  caption,
  action,
  announce = true,
  className,
}: ContextMeterProps) {
  const [hot, setHot] = useState<string | null>(null);
  const sizes = kinds.map((c) => (Number.isFinite(c.value) ? Math.max(0, c.value) : 0));
  const used = sizes.reduce((a, b) => a + b, 0);
  const whole = Math.max(capacity ?? used, used);
  const still = prefersReducedMotion();

  /* the order is set when the set of kinds changes, never by a new reading,
     so a kind that shrinks folds in place */
  const ids = kinds.map((c) => c.id).join('|');
  const [ordered, setOrdered] = useState(() => ({ ids, order: orderFor(sizes) }));
  if (ordered.ids !== ids) setOrdered({ ids, order: orderFor(sizes) });
  const order = ordered.ids === ids ? ordered.order : orderFor(sizes);

  /* which kind each dot is, now and the reading before: the dots that
     differ between them, and so the ripple's delays, come from those two */
  const owner = ownersFor(order, sizes, whole);
  const ownerKey = owner.join(',');
  const [field, setField] = useState(() => ({ key: ownerKey, now: owner, was: owner, n: 0 }));
  if (field.key !== ownerKey) {
    setField({ key: ownerKey, now: owner, was: field.now, n: field.n + 1 });
  }
  /* the swap only plays once the reading has changed: on first paint
     there is nothing to swap from */
  const moved = field.n > 0 && !still;
  const delays = moved ? rippleDelays(field.was, owner) : null;

  /* `data-wave` flips a/b on every press, which is what restarts the keyframes */
  const [wave, setWave] = useState<'a' | 'b' | undefined>(undefined);

  /* the big number rolls toward whatever it is showing */
  const hotKind = hot ? kinds.findIndex((c) => c.id === hot) : -1;
  const target = hotKind >= 0 ? sizes[hotKind] : used;
  /* which way the wheels turn: up for more, down for less */
  const [roll, setRoll] = useState({ target, up: true });
  if (roll.target !== target) setRoll({ target, up: target > roll.target });

  const slot = new Map(order.map((ci, n) => [ci, n % PALETTE_SIZE]));
  const kindColour = (ci: number) =>
    (colour === 'Colour' && kinds[ci]?.color) || `var(--k-${slot.get(ci) ?? 0})`;
  const { outer, inner } = CORNERS[variant];
  const room = whole - used;
  /* an empty kind draws nothing: a 3px sliver would claim a share it does not have */
  const filled = order.filter((ci) => sizes[ci] > 0);

  return (
    <div
      className={[styles.ctx, variant === 'inline' ? styles.inline : '', className]
        .filter(Boolean)
        .join(' ')}
      data-hot={hot || undefined}
      data-mono={colour === 'Mono' || undefined}
      onPointerLeave={() => setHot(null)}
    >
      {/* only what reads at a glance: the name, and the one action */}
      <div className={styles.head}>
        <span className={styles.title}>{title}</span>
        {action && (
          <button
            type="button"
            className={styles.act}
            data-quiet={action.quiet || undefined}
            onClick={() => {
              setWave((current) => (current === 'a' ? 'b' : 'a'));
              action.onClick();
            }}
          >
            {action.label}
          </button>
        )}
      </div>
      <div className={styles.figure} aria-live={announce ? 'polite' : undefined}>
        <span className={styles.num}>
          <span className={styles.sr}>{format(target)}</span>
          <Roll text={format(target)} up={roll.up} still={still} />
        </span>
        <span className={styles.of}>{hotKind >= 0 ? kinds[hotKind].name : caption}</span>
      </div>
      {style === 'Bar' ? (
        /* the bar: one segment per kind, as wide as its share, and the
           room left as a faint tail. Compact eases the chat's width */
        /* leaving the field, not the card, is what puts the total back */
        /* ── COMPACT SQUEEZES, IT DOES NOT RESHUFFLE ──────────
           The order is the uncompacted one, biggest first, and it
           never changes: re-sorting made the chat and the files
           cross each other mid-move. The widths are real flex-grow
           transitions rather than a layout scale, so the corners
           stay true every frame; the chat gives a squeeze as it
           folds, and a softer one runs down the bar after it.
           `data-wave` flips a/b on every press, which is what
           restarts the keyframes. */
        <div
          className={styles.bar}
          aria-hidden="true"
          data-wave={wave}
          onPointerLeave={() => setHot(null)}
        >
          {filled.map((ci, n) => {
            const c = kinds[ci];
            return (
              <i
                key={c.id}
                className={styles.seg}
                data-dim={(hot !== null && c.id !== hot) || undefined}
                /* the bar is one rounded shape cut into pieces: round at
                   its two ends, nearly square where two pieces meet */
                style={
                  {
                    flexGrow: sizes[ci],
                    background: kindColour(ci),
                    ...corners(n === 0, room <= 0 && n === filled.length - 1, outer, inner),
                    '--ctx-wave': `${n * 55}ms`,
                    /* the biggest share gives the most, as the chat does in the original */
                    '--ctx-give': n === 0 ? 0.78 : 0.93,
                  } as CSSProperties
                }
                onPointerEnter={() => setHot(c.id)}
              />
            );
          })}
          {(room > 0 || used === 0) && (
            <i
              className={`${styles.seg} ${styles.segRoom}`}
              style={{
                flexGrow: used === 0 ? 1 : room,
                ...corners(used === 0, true, outer, inner),
              }}
              data-dim={hot !== null || undefined}
              onPointerEnter={() => setHot(null)}
            />
          )}
        </div>
      ) : (
        <div
          className={styles.grid}
          /* the field gives under the press as the bar does, its
             floor on the sound's knock */
          data-wave={wave}
          style={{
            /* fixed tracks, not fractions: a fraction lands each column on
               its own sub-pixel, and neighbouring squares round to
               different sizes */
            gridTemplateRows: `repeat(${ROWS}, ${DOT_H}px)`,
            gridTemplateColumns: `repeat(${COLS}, ${DOT_W}px)`,
            gap: GAP,
          }}
          aria-hidden="true"
          onPointerLeave={() => setHot(null)}
        >
          {owner.map((o, i) => {
            const was = field.was[i] ?? null;
            const delay = delays?.[i] ?? 0;
            const swap = delay ? (o === null ? 'drain' : 'fill') : undefined;
            return (
              <i
                /* a dot that changes kind is a new element, so its swap
                   animation starts again; the rest keep theirs */
                key={swap ? `${i}:${field.n}` : i}
                className={styles.dot}
                data-swap={swap}
                data-dim={(hot !== null && (o === null || kinds[o].id !== hot)) || undefined}
                style={
                  {
                    background: o === null ? undefined : kindColour(o),
                    ...(swap
                      ? {
                          transitionDelay: `${delay}ms`,
                          animationDelay: `${delay}ms`,
                          '--was': was === null ? 'var(--ctx-empty)' : kindColour(was),
                          '--now': o === null ? 'var(--ctx-empty)' : kindColour(o),
                        }
                      : null),
                  } as CSSProperties
                }
                onPointerEnter={() => setHot(o === null ? null : kinds[o].id)}
              />
            );
          })}
        </div>
      )}
      <div className={styles.chips} onPointerLeave={() => setHot(null)}>
        {order.map((ci) => {
          const c = kinds[ci];
          return (
            <button
              key={c.id}
              type="button"
              className={styles.chip}
              data-on={hot === c.id || undefined}
              data-empty={sizes[ci] === 0 || undefined}
              onPointerEnter={() => setHot(c.id)}
              onFocus={() => setHot(c.id)}
              onBlur={() => setHot(null)}
            >
              <i className={styles.swatch} style={{ background: kindColour(ci) }} />
              {c.name}
              <span className={styles.chipValue}>{format(sizes[ci])}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
