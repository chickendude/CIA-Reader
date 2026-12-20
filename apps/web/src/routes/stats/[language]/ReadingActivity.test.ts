import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReadingActivity from './ReadingActivity.svelte';
import { chartScale, chartSeries, formatAmount, periodSummary, readChartView } from './activity';

beforeEach(() => {
  // Give the chart a narrow viewport in jsdom, which has no layout engine.
  vi.stubGlobal('ResizeObserver', class {
    observe = vi.fn();
    unobserve = vi.fn();
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(240);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const props = {
  view: readChartView(), viewKey: 'stats_view_user', today: '2026-03-09', known: 110,
  days: [
    { day: '2026-03-09', words: 125, milliseconds: 62000, change: -2 },
    { day: '2026-03-07', words: 250, milliseconds: 58000, change: 5 },
    { day: '2026-02-28', words: 300, milliseconds: 3600000, change: 7 },
  ],
};

it('remembers chart choices and keeps the same period table for every metric and range', async () => {
  const cookie = vi.spyOn(document, 'cookie', 'set');
  const { container } = render(ReadingActivity, props);
  const table = screen.getByRole('table', { name: 'Activity by period' });
  const summary = table.textContent;
  expect(screen.getAllByRole('columnheader').map(cell => cell.textContent))
    .toEqual(['Time period', 'Pages', 'New words', 'Time']);
  expect(screen.getByRole('row', { name: 'Today 0.5 (0.5/day) -2 (-2/day) 1m 2s (1m 2s/day)' })).toBeTruthy();
  expect(screen.getByRole('row', { name: 'All time 2.7 (0.27/day) 10 (1/day) 1h 2m (6m 12s/day)' })).toBeTruthy();
  expect(container.querySelectorAll('rect')).toHaveLength(30);
  expect(container.querySelector('polyline')).toBeNull();
  await fireEvent.click(screen.getByRole('radio', { name: 'Words read' }));
  await fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
  expect(container.querySelectorAll('rect')).toHaveLength(7);
  expect(container.querySelector('strong')?.textContent).toBe('375');
  expect(table.textContent).toBe(summary);
  await fireEvent.click(screen.getByRole('radio', { name: 'Reading time' }));
  expect(container.querySelectorAll('rect')).toHaveLength(7);
  expect(container.querySelector('strong')?.textContent).toBe('2m');
  expect(table.textContent).toBe(summary);
  expect(cookie).toHaveBeenLastCalledWith(expect.stringContaining('stats_view_user=time.7; Path=/stats;'));
  await fireEvent.click(screen.getByRole('radio', { name: 'All time' }));
  expect(screen.getByRole('slider').getAttribute('max')).toBe('1');
  expect(container.querySelectorAll('rect')).toHaveLength(2);
  await fireEvent.click(screen.getByRole('radio', { name: 'Known words' }));
  expect(container.querySelectorAll('rect')).toHaveLength(0);
  expect(container.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(2);
  expect(screen.getByRole('table').textContent).toBe(summary);
});

it('scales daily bars from zero and lets the reader inspect inactive days', async () => {
  const { container } = render(ReadingActivity, { ...props, view: readChartView('pages.7') });
  const bars = container.querySelectorAll('rect');
  const heights = Array.from(bars, bar => Number(bar.getAttribute('height')));
  expect(heights[4]).toBeGreaterThan(0);
  expect(heights[5]).toBe(0);
  expect(heights[6]).toBe(heights[4]! / 2);
  const slider = screen.getByRole('slider', { name: 'Pages read by day' });
  const plot = container.querySelector<HTMLElement>('.track')!;
  expect(screen.queryByRole('tooltip')).toBeNull();
  vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 700, 200));
  await fireEvent(plot, new MouseEvent('pointerdown', { bubbles: true, clientX: 609 }));
  expect(document.activeElement).toBe(slider);
  expect(screen.getByRole('tooltip').textContent).toContain('Mar 8, 2026 0 pages');
  expect(slider.getAttribute('aria-valuetext')).toBe('Mar 8, 2026, 0');
  await fireEvent(plot, new MouseEvent('pointermove', { bubbles: true, clientX: 710 }));
  expect(screen.getByRole('tooltip').textContent).toContain('Mar 9, 2026 0.5 pages');
  expect(slider.getAttribute('aria-valuetext')).toBe('Mar 9, 2026, 0.5');
  await fireEvent.input(slider, { target: { value: '4' } });
  expect(slider.getAttribute('aria-valuetext')).toBe('Mar 7, 2026, 1');
  expect(container.querySelector('rect.selected')).toBe(bars[4]);
  await fireEvent.pointerLeave(plot);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('shows the daily value on focus and dismisses it on Escape or blur', async () => {
  render(ReadingActivity, { ...props, view: readChartView('time.7') });
  const slider = screen.getByRole('slider');
  await fireEvent.focus(slider);
  expect(screen.getByRole('tooltip').textContent).toContain('Mar 9, 2026 1m 2s');
  expect(slider.getAttribute('aria-describedby')).toBe(screen.getByRole('tooltip').id);
  await fireEvent.keyDown(slider, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(slider.hasAttribute('aria-describedby')).toBe(false);
  await fireEvent.input(slider, { target: { value: '4' } });
  expect(screen.getByRole('tooltip').textContent).toContain('Mar 7, 2026 58s');
  await fireEvent.blur(slider);
  expect(screen.queryByRole('tooltip')).toBeNull();
});

it('shows closing balances, net changes and gaps before tracking started', async () => {
  render(ReadingActivity, { ...props, view: readChartView('known.30') });
  const slider = screen.getByRole('slider', { name: 'Known words by day' });
  expect(slider.getAttribute('aria-valuetext')).toBe('Mar 9, 2026, 110 -2');
  await fireEvent.input(slider, { target: { value: '28' } });
  expect(slider.getAttribute('aria-valuetext')).toBe('Mar 8, 2026, 112');
  await fireEvent.input(slider, { target: { value: '27' } });
  expect(slider.getAttribute('aria-valuetext')).toBe('Mar 7, 2026, 112 +5');
  expect(screen.getByRole('tooltip').textContent).toContain('Mar 7, 2026 112 (+5)');
  await fireEvent.input(slider, { target: { value: '19' } });
  expect(slider.getAttribute('aria-valuetext')).toBe('Feb 27, 2026, No data');
  expect(screen.getByRole('tooltip').textContent).toContain('No data');
  expect(screen.getByRole('row', { name: 'This month March 1.5 (0.17/day) 3 (0.33/day) 2m (13s/day)' })).toBeTruthy();
});

it('keeps an existing known count without inventing earlier balances', () => {
  const { container } = render(ReadingActivity, { ...props, days: [], view: readChartView('known.all') });
  expect(screen.getByRole('row', { name: 'All time 0 (0/day) 0 (0/day) 0s (0s/day)' })).toBeTruthy();
  expect(container.querySelector('polyline')).toBeNull();
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('March 2026, 110');
});

it('keeps today available after traveling to an earlier time zone', () => {
  const tomorrow = [{ day: '2026-03-10', words: 250, milliseconds: 40000, change: 0 }];
  const series = chartSeries(tomorrow, props.today, 25, readChartView('known.all'));
  expect(series.points).toEqual([{ from: props.today, to: props.today, amount: 25, change: 0 }]);
  expect(periodSummary(tomorrow, props.today)[7]?.pages.total).toBe(0);
});

const decade = {
  ...props, today: '2026-12-20', known: 150,
  days: [
    { day: '2026-12-20', words: 110, milliseconds: 6_000, change: -2 },
    { day: '2026-11-10', words: 140, milliseconds: 9_000, change: 7 },
    { day: '2026-11-09', words: 350, milliseconds: 2_000, change: 4 },
    { day: '2016-12-21', words: 400, milliseconds: 3_000, change: 1 },
  ],
};

it('keeps daily views and groups a decade into calendar months, including inactive months', () => {
  const { days, today, known } = decade;
  const daily = chartSeries(days, today, known, readChartView('words.90'));
  expect(daily.points).toHaveLength(90);
  expect(daily.points.every(point => point.from === point.to)).toBe(true);
  const all = chartSeries(days, today, known, readChartView('words.all'));
  expect(all.monthly).toBe(true);
  expect(all.points).toHaveLength(121);
  expect(all.points[0]).toMatchObject({ from: '2016-12-21', to: '2016-12-31', amount: 400 });
  expect(all.points[1]).toMatchObject({ from: '2017-01-01', to: '2017-01-31', amount: 0 });
  expect(all.points.at(-2)).toMatchObject({ from: '2026-11-01', to: '2026-11-30', amount: 490 });
  expect(all.points.at(-1)).toMatchObject({ from: '2026-12-01', to: today, amount: 110 });
  expect(all.points).toContainEqual({ from: '2024-02-01', to: '2024-02-29', amount: 0, change: 0 });
  let next = Date.parse('2016-12-21');
  for (const point of all.points) {
    expect(Date.parse(point.from)).toBe(next);
    expect(point.from.slice(0, 7)).toBe(point.to.slice(0, 7));
    next = Date.parse(point.to) + 86_400_000;
  }
  for (const [metric, total] of [['pages', 4], ['words', 1000], ['time', 20000]] as const) {
    const series = chartSeries(days, today, known, { metric, range: 'all' });
    expect(series.total).toBe(total);
    expect(series.points.reduce((sum, p) => sum + p.amount!, 0)).toBeCloseTo(total);
  }
  const line = chartSeries(days, today, known, readChartView('known.all'));
  expect(line.points.at(-1)).toMatchObject({ amount: 150, change: -2 });
  expect(line.points.at(-2)).toMatchObject({ amount: 152, change: 11 });
  expect(line.points[1]).toMatchObject({ amount: 141, change: 0 });
  expect(line.change).toBe(10);
});

it('shows the monthly totals, closing balances and changes for the selected month', async () => {
  const { container } = render(ReadingActivity, { ...decade, view: readChartView('pages.all') });
  expect(screen.getByText('Jul 2019 – Dec 2026')).toBeTruthy();
  expect(container.querySelectorAll('rect')).toHaveLength(121);
  const slider = screen.getByRole('slider', { name: 'Pages read by month' });
  await fireEvent.focus(slider);
  expect(screen.getByRole('tooltip').textContent).toContain('December 2026 0.44 pages');
  await fireEvent.input(slider, { target: { value: '0' } });
  expect(slider.getAttribute('aria-valuetext')).toBe('December 2016, 1.6');
  await fireEvent.blur(slider);
  await fireEvent.click(screen.getByRole('radio', { name: 'Known words' }));
  expect(container.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(121);
  await fireEvent.input(slider, { target: { value: '119' } });
  expect(slider.getAttribute('aria-valuetext')).toBe('November 2026, 152 +11');
  expect(screen.getByRole('tooltip').textContent).toContain('November 2026 152 (+11)');
});

it('opens on the latest months and follows keyboard selection across the full history', async () => {
  render(ReadingActivity, { ...decade, view: readChartView('words.all') });
  expect(screen.getByText('Jul 2019 – Dec 2026')).toBeTruthy();
  const slider = screen.getByRole('slider', { name: 'Words read by month' });
  expect(screen.getByRole('button', { name: 'Later months' }).hasAttribute('disabled')).toBe(true);
  await fireEvent.input(slider, { target: { value: '0' } });
  expect(screen.getByText('Dec 2016 – May 2024')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Earlier months' }).hasAttribute('disabled')).toBe(true);
  await fireEvent.input(slider, { target: { value: '120' } });
  expect(screen.getByText('Jul 2019 – Dec 2026')).toBeTruthy();
  expect(slider.getAttribute('aria-valuetext')).toBe('December 2026, 110');
});

it('updates the visible months on native scroll without inspecting a bar', async () => {
  const { container } = render(ReadingActivity, { ...decade, view: readChartView('pages.all') });
  const scroller = container.querySelector<HTMLElement>('.scroll')!;
  expect(screen.getAllByRole('slider')).toHaveLength(1);
  await fireEvent.pointerDown(scroller);
  expect(screen.queryByRole('tooltip')).toBeNull();
  await fireEvent.scroll(scroller, { target: { scrollLeft: -32 } });
  expect(screen.getByText('Jul 2018 – Dec 2025')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Later months' }).hasAttribute('disabled')).toBe(false);
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('December 2025, 0');
});

it('matches the 90-day bar width and returns to the newest month when reopening All time', async () => {
  const { container } = render(ReadingActivity, { ...decade, view: readChartView('pages.90') });
  const barWidth = () => Number(container.querySelector('rect')?.getAttribute('width'));
  const dailyWidth = barWidth();
  await fireEvent.click(screen.getByRole('radio', { name: 'All time' }));
  const track = container.querySelector<HTMLElement>('.track')!;
  expect(barWidth() * parseFloat(track.style.width) / 100).toBeCloseTo(dailyWidth);
  await fireEvent.scroll(track.parentElement!, { target: { scrollLeft: -32 } });
  expect(screen.getByText('Jul 2018 – Dec 2025')).toBeTruthy();
  await fireEvent.click(screen.getByRole('radio', { name: '90 days' }));
  await fireEvent.click(screen.getByRole('radio', { name: 'All time' }));
  expect(screen.getByRole('slider', { name: 'Pages read by month' }).getAttribute('aria-valuetext'))
    .toBe('December 2026, 0.44');
  expect(screen.getByRole('button', { name: 'Later months' }).hasAttribute('disabled')).toBe(true);
});

it('includes inactive days in calendar averages across DST and starts weeks on Monday', () => {
  const summary = periodSummary(props.days, props.today);
  expect(summary[2]).toMatchObject({ detail: 'Mon, Mar 9', pages: { total: 0.5, average: 0.5 } });
  expect(summary[3]).toMatchObject({
    pages: { total: 1.5, average: 1.5 / 9 },
    newWords: { total: 3, average: 3 / 9 },
    time: { total: 120000, average: 120000 / 9 },
  });
  expect(summary[4]?.pages).toEqual({ total: 1.2, average: 1.2 / 28 });
  expect(summary[6]?.pages).toEqual({ total: 2.7, average: 2.7 / 68 });
  expect(summary[7]?.pages).toEqual({ total: 2.7, average: 2.7 / 10 });
});

it('handles Sundays, year boundaries and leap days without rounding partial pages early', () => {
  const days = ['2025-01-05', '2024-12-30', '2024-12-29', '2024-11-01'].map(day =>
    ({ day, words: 1, milliseconds: 0, change: 0 }));
  const rows = periodSummary(days, '2025-01-05');
  expect(rows[2]).toMatchObject({ detail: 'Mon, Dec 30', pages: { total: 2 / 250, average: 2 / 250 / 7 } });
  expect(rows[4]).toMatchObject({ detail: 'December', pages: { total: 2 / 250 } });
  expect(rows[5]).toMatchObject({ label: 'November 2024', pages: { total: 1 / 250 } });
  expect(rows[6]?.pages.total).toBe(1 / 250);
  const leap = periodSummary([{ ...days[0]!, day: '2024-02-29', change: 1 }], '2024-03-01');
  expect(leap[4]?.newWords.average).toBe(1 / 29);
});

it('ignores invalid saved settings and scales flat and high-value series', () => {
  expect(readChartView('garbage.9999999')).toEqual({ metric: 'pages', range: '30' });
  for (const metric of ['pages', 'words', 'time', 'known'] as const) {
    const { points } = chartSeries([], props.today, 44228, { metric, range: '7' });
    const scale = chartScale(metric, points);
    const y = scale.y(points.at(-1)!.amount!);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThanOrEqual(100);
    expect(new Set(scale.ticks.map(t => formatAmount(metric, t))).size).toBe(scale.ticks.length);
  }
});
