import { beforeAll, describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import { AreaChart } from '@/components/charts/AreaChart';
import { xTickIndices } from '@/components/charts/axis';
import { ContextMeter } from '@/components/ui/ContextMeter';
import { ownersFor, rippleDelays } from '@/components/ui/ContextMeter/field';
import { RequestMeter } from '@/components/providers/RequestMeter';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('context meter field', () => {
  test('fills one dot per two-hundredth of the whole, in the given order, then leaves room', () => {
    // 50 + 25 of 100: 100 dots for kind 1 (ordered first), 50 for kind 0, 50 empty.
    const owners = ownersFor([1, 0], [25, 50], 100);
    expect(owners).toHaveLength(200);
    expect(owners.slice(0, 100).every((o) => o === 1)).toBe(true);
    expect(owners.slice(100, 150).every((o) => o === 0)).toBe(true);
    expect(owners.slice(150).every((o) => o === null)).toBe(true);
  });

  test('never fills more dots than the field has', () => {
    const owners = ownersFor([0, 1], [180, 90], 200);
    expect(owners).toHaveLength(200);
    expect(owners.includes(null)).toBe(false);
  });

  test('ripple delays start at 1, end at the ripple length and skip unchanged dots', () => {
    const was = [0, 0, 0, 1, 1, null];
    const now = [0, 0, 1, 1, null, null];
    const delays = rippleDelays(was, now);
    expect(delays).toEqual([0, 0, 1, 0, 221, 0]);
    expect(rippleDelays(now, now).every((d) => d === 0)).toBe(true);
  });
});

describe('context meter rendering', () => {
  test('shows the total, the caption and a chip per kind; an empty kind draws no segment', () => {
    const html = renderToStaticMarkup(
      createElement(ContextMeter, {
        title: 'Context',
        caption: 'of 200K',
        capacity: 200,
        kinds: [
          { id: 'chat', name: 'Chat', value: 120 },
          { id: 'tools', name: 'Tools', value: 0 },
        ],
      })
    );
    expect(html).toContain('Context');
    expect(html).toContain('of 200K');
    expect(html).toContain('Chat');
    expect(html).toContain('Tools');
    // Two segments: the chat and the room. The empty tools kind keeps only its chip.
    expect(html.match(/flex-grow/g)).toHaveLength(2);
    expect(html).toContain('data-empty="true"');
  });

  test('request meter reads the total and the success rate for a credential', () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(RequestMeter, { success: 1284, failure: 21 })
      )
    );
    expect(html).toContain('Requests');
    expect(html).toContain('1,305');
    expect(html).toMatch(/98\.4\s?% success/);
    expect(html).toContain('Failure');
  });

  test('request meter with no traffic says so instead of a rate', () => {
    const html = renderToStaticMarkup(
      createElement(I18nextProvider, { i18n }, createElement(RequestMeter, { success: 0, failure: 0 }))
    );
    expect(html).toContain(i18n.t('status_bar.no_requests'));
    expect(html).not.toContain('NaN');
  });
});

describe('area chart', () => {
  test('x ticks always include the first and last points without duplicates', () => {
    expect(xTickIndices(0, 5)).toEqual([]);
    expect(xTickIndices(1, 5)).toEqual([0]);
    expect(xTickIndices(20, 5)).toEqual([0, 5, 10, 14, 19]);
    expect(xTickIndices(3, 5)).toEqual([0, 1, 2]);
  });

  test('renders an area and a line per series, labelled axes and the summary', () => {
    const data = [
      { t: '12:00', ok: 4, bad: 0 },
      { t: '12:10', ok: 9, bad: 2 },
      { t: '12:20', ok: 6, bad: 1 },
    ];
    const html = renderToStaticMarkup(
      createElement(AreaChart<(typeof data)[number]>, {
        data,
        ariaLabel: '22 requests',
        xLabel: (d) => d.t,
        series: [
          { key: 'ok', label: 'Success', color: 'var(--viz-neutral)', value: (d) => d.ok },
          { key: 'bad', label: 'Failure', color: 'var(--viz-failure)', value: (d) => d.bad },
        ],
      })
    );
    expect(html).toContain('aria-label="22 requests"');
    expect(html).toContain('12:00');
    expect(html).toContain('12:20');
    // Two gradient areas + two lines, all real path data.
    expect(html.match(/<path d="M/g)).toHaveLength(4);
    expect(html).not.toContain('NaN');
  });

  test('a single point and non-finite values still render without NaN', () => {
    const html = renderToStaticMarkup(
      createElement(AreaChart<number>, {
        data: [Number.NaN],
        ariaLabel: 'one',
        xLabel: () => 'now',
        series: [{ key: 'v', label: 'V', color: 'red', value: (d) => d }],
      })
    );
    expect(html).toContain('now');
    expect(html).not.toContain('NaN');
  });
});
