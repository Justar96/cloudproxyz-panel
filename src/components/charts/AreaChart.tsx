import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { motion, useSpring } from 'motion/react';
import { scaleLinear } from 'd3-scale';
import { area as d3Area, curveMonotoneX, line as d3Line } from 'd3-shape';
import { prefersReducedMotion } from '@/hooks/motion';
import { xTickIndices } from './axis';
import styles from './AreaChart.module.scss';

/*
 * Area chart ported from bklit's area-chart + chart-tooltip (ui.bklit.com, shadcn registry):
 * d3 scales and monotone curves, a vertical gradient under each line, recessive grid rows,
 * a faded crosshair, haloed dots and a floating tooltip panel. Tailwind classes became the
 * SCSS module beside this file and bklit's --chart-* variables map onto our theme tokens there.
 *
 * Interaction follows bklit: the crosshair and dots spring to the hovered point (stiffness 300,
 * damping 30), and above DISCRETE_THRESHOLD points they snap instead, since a spring lags
 * behind a dense series. Reduced motion always snaps. Arrow keys walk the points.
 */

export interface AreaSeries<T> {
  key: string;
  label: string;
  /** Any CSS colour, normally a --viz-* token. */
  color: string;
  value: (datum: T) => number;
}

export interface AreaChartProps<T> {
  data: T[];
  series: AreaSeries<T>[];
  /** Short label for the x axis and the tooltip title. */
  xLabel: (datum: T, index: number) => string;
  /** Longer tooltip title; defaults to xLabel. */
  tooltipTitle?: (datum: T, index: number) => string;
  /** Extra line under the tooltip rows (a rate, a total). */
  tooltipFooter?: (datum: T, index: number) => ReactNode;
  ariaLabel: string;
  height?: number;
  formatValue?: (value: number) => string;
}

const MARGIN = { top: 12, right: 12, bottom: 28, left: 44 };
/** Width used before the first measurement (and in static rendering). */
const FALLBACK_WIDTH = 640;
const Y_TICKS = 4;
/** bklit's DISCRETE_INTERACTION_LABEL_THRESHOLD. */
const DISCRETE_THRESHOLD = 60;
const SPRING = { stiffness: 300, damping: 30 };
/** bklit's tooltip-dot: core radius, halo as a multiple of it, halo opacity. */
const DOT_RADIUS = 4;
const HALO_SCALE = 2.6;
const HALO_OPACITY = 0.24;
/** Gap between the crosshair and the panel. */
const PANEL_OFFSET = 14;

const defaultFormat = (value: number) => value.toLocaleString();

function sanitize(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function AreaChart<T>({
  data,
  series,
  xLabel,
  tooltipTitle = xLabel,
  tooltipFooter,
  ariaLabel,
  height = 220,
  formatValue = defaultFormat,
}: AreaChartProps<T>) {
  const uid = useId().replace(/:/g, '');
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(FALLBACK_WIDTH);
  const [active, setActive] = useState<number | null>(null);

  useLayoutEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const measure = () => setWidth(Math.max(120, Math.round(node.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerHeight = Math.max(0, height - MARGIN.top - MARGIN.bottom);

  const geometry = useMemo(() => {
    const values = series.map((s) => data.map((d) => sanitize(s.value(d))));
    const peak = Math.max(1, ...values.flat());
    const x = scaleLinear()
      .domain([0, Math.max(1, data.length - 1)])
      .range(data.length === 1 ? [innerWidth / 2, innerWidth / 2] : [0, innerWidth]);
    const y = scaleLinear().domain([0, peak]).range([innerHeight, 0]).nice(Y_TICKS);
    const areaPath = d3Area<number>()
      .x((_, i) => x(i))
      .y0(innerHeight)
      .y1((v) => y(v))
      .curve(curveMonotoneX);
    const linePath = d3Line<number>()
      .x((_, i) => x(i))
      .y((v) => y(v))
      .curve(curveMonotoneX);
    return {
      x,
      y,
      values,
      yTicks: y.ticks(Y_TICKS),
      paths: values.map((v) => ({ area: areaPath(v) ?? '', line: linePath(v) ?? '' })),
    };
  }, [data, series, innerWidth, innerHeight]);

  const xTicks = useMemo(
    () => xTickIndices(data.length, innerWidth >= 480 ? 5 : 3),
    [data.length, innerWidth]
  );

  const animate = !prefersReducedMotion() && data.length <= DISCRETE_THRESHOLD;

  const pick = (clientX: number) => {
    const node = wrapRef.current;
    if (!node || data.length === 0) return;
    const rect = node.getBoundingClientRect();
    const px = clientX - rect.left - MARGIN.left;
    const index = Math.round(geometry.x.invert(px));
    setActive(Math.max(0, Math.min(data.length - 1, index)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (data.length === 0) return;
    const last = data.length - 1;
    const current = active ?? last;
    const next =
      event.key === 'ArrowLeft'
        ? current - 1
        : event.key === 'ArrowRight'
          ? current + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (event.key === 'Escape') {
      setActive(null);
      return;
    }
    if (next === null) return;
    event.preventDefault();
    setActive(Math.max(0, Math.min(last, active === null ? current : next)));
  };

  const activeX = active === null ? 0 : geometry.x(active);
  const flip = activeX > innerWidth * 0.6;
  const datum = active === null ? undefined : data[active];

  return (
    <div
      ref={wrapRef}
      className={styles.chart}
      style={{ height }}
      role="group"
      aria-label={ariaLabel}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
    >
      <svg
        className={styles.svg}
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          {series.map((s) => (
            /* bklit's area-gradient-defs: the series colour, fading to nothing at the floor */
            <linearGradient key={s.key} id={`${uid}-${s.key}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" style={{ stopColor: s.color, stopOpacity: 0.22 }} />
              <stop offset="100%" style={{ stopColor: s.color, stopOpacity: 0 }} />
            </linearGradient>
          ))}
          <linearGradient id={`${uid}-crosshair`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" className={styles.crosshairStop} style={{ stopOpacity: 0 }} />
            <stop offset="10%" className={styles.crosshairStop} style={{ stopOpacity: 1 }} />
            <stop offset="90%" className={styles.crosshairStop} style={{ stopOpacity: 1 }} />
            <stop offset="100%" className={styles.crosshairStop} style={{ stopOpacity: 0 }} />
          </linearGradient>
        </defs>
        <g transform={`translate(${MARGIN.left}, ${MARGIN.top})`}>
          {/* Grid rows: recessive, crisp, one per y tick */}
          <g aria-hidden="true">
            {geometry.yTicks.map((tick) => (
              <g key={tick} transform={`translate(0, ${geometry.y(tick)})`}>
                <line
                  className={tick === 0 ? styles.baseline : styles.gridLine}
                  x1={0}
                  x2={innerWidth}
                  shapeRendering="crispEdges"
                />
                <text className={styles.yTick} x={-10} dy="0.32em" textAnchor="end">
                  {formatValue(tick)}
                </text>
              </g>
            ))}
          </g>

          {series.map((s, i) => (
            <g key={s.key}>
              <path d={geometry.paths[i].area} fill={`url(#${uid}-${s.key})`} />
              <path
                d={geometry.paths[i].line}
                className={styles.line}
                style={{ stroke: s.color }}
              />
            </g>
          ))}

          <g aria-hidden="true">
            {xTicks.map((index) => (
              <text
                key={index}
                className={styles.xTick}
                x={geometry.x(index)}
                y={innerHeight + 20}
                textAnchor={
                  index === 0 && data.length > 1
                    ? 'start'
                    : index === data.length - 1 && data.length > 1
                      ? 'end'
                      : 'middle'
                }
              >
                {xLabel(data[index], index)}
              </text>
            ))}
          </g>

          {active !== null && (
            <Pointer
              x={activeX}
              height={innerHeight}
              animate={animate}
              gradientId={`${uid}-crosshair`}
              dots={series.map((s, i) => ({
                key: s.key,
                color: s.color,
                y: geometry.y(geometry.values[i][active]),
              }))}
            />
          )}

          {/* Hit area: the whole plot, so the pointer never has to find a 2px line */}
          <rect
            className={styles.hit}
            width={innerWidth}
            height={innerHeight}
            onPointerMove={(event: PointerEvent<SVGRectElement>) => pick(event.clientX)}
            onPointerDown={(event: PointerEvent<SVGRectElement>) => pick(event.clientX)}
            onPointerLeave={() => setActive(null)}
          />
        </g>
      </svg>

      {datum !== undefined && active !== null && (
        <Panel
          left={MARGIN.left + activeX + (flip ? -PANEL_OFFSET : PANEL_OFFSET)}
          flip={flip}
          animate={animate}
        >
          <span className={styles.panelTitle}>{tooltipTitle(datum, active)}</span>
          {series.map((s, i) => (
            <span key={s.key} className={styles.panelRow}>
              <span className={styles.panelSwatch} style={{ background: s.color }} />
              {s.label}
              <b>{formatValue(geometry.values[i][active])}</b>
            </span>
          ))}
          {tooltipFooter && (
            <span className={styles.panelFooter}>{tooltipFooter(datum, active)}</span>
          )}
        </Panel>
      )}
    </div>
  );
}

/** bklit's tooltip-indicator + tooltip-dot: a faded 1px crosshair and a haloed dot per series. */
function Pointer({
  x,
  height,
  animate,
  gradientId,
  dots,
}: {
  x: number;
  height: number;
  animate: boolean;
  gradientId: string;
  dots: { key: string; color: string; y: number }[];
}) {
  const springX = useSpring(x, SPRING);
  useEffect(() => {
    if (animate) springX.set(x);
    else springX.jump(x);
  }, [animate, springX, x]);
  return (
    <g aria-hidden="true" pointerEvents="none">
      <motion.rect
        x={springX}
        width={1}
        height={height}
        y={0}
        fill={`url(#${gradientId})`}
        transform="translate(-0.5, 0)"
      />
      {dots.map((dot) => (
        <Dot key={dot.key} x={x} y={dot.y} color={dot.color} animate={animate} />
      ))}
    </g>
  );
}

function Dot({ x, y, color, animate }: { x: number; y: number; color: string; animate: boolean }) {
  const cx = useSpring(x, SPRING);
  const cy = useSpring(y, SPRING);
  useEffect(() => {
    if (animate) {
      cx.set(x);
      cy.set(y);
    } else {
      cx.jump(x);
      cy.jump(y);
    }
  }, [animate, cx, cy, x, y]);
  return (
    <>
      <motion.circle
        cx={cx}
        cy={cy}
        r={DOT_RADIUS * HALO_SCALE}
        fill={color}
        fillOpacity={HALO_OPACITY}
      />
      {/* 2px surface ring keeps the dot legible where it crosses another line */}
      <motion.circle cx={cx} cy={cy} r={DOT_RADIUS} fill={color} className={styles.dotCore} />
    </>
  );
}

/** The floating panel: follows the crosshair and opens on whichever side has room. */
function Panel({
  left,
  flip,
  animate,
  children,
}: {
  left: number;
  flip: boolean;
  animate: boolean;
  children: ReactNode;
}) {
  const springLeft = useSpring(left, SPRING);
  useEffect(() => {
    if (animate) springLeft.set(left);
    else springLeft.jump(left);
  }, [animate, springLeft, left]);
  return (
    <motion.div
      className={styles.panel}
      style={{ left: springLeft, translateX: flip ? '-100%' : '0%' }}
      role="status"
    >
      {children}
    </motion.div>
  );
}
