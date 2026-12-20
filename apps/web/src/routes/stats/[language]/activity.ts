export const metrics = [
  { value: 'pages', label: 'Pages read' },
  { value: 'words', label: 'Words read' },
  { value: 'time', label: 'Reading time' },
  { value: 'known', label: 'Known words' },
] as const;

export const ranges = [
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: 'all', label: 'All time' },
] as const;

export type Metric = (typeof metrics)[number]['value'];
export type ChartView = { metric: Metric; range: (typeof ranges)[number]['value'] };
type Day = { day: string; words: number; milliseconds: number; change: number };

export function readChartView(saved?: string): ChartView {
  const [metric, range] = saved?.split('.') ?? [];
  return {
    metric: metrics.find(m => m.value === metric)?.value ?? 'pages',
    range: ranges.find(r => r.value === range)?.value ?? '30',
  };
}

const dayMs = 86_400_000;
const iso = (date: number) => new Date(date).toISOString().slice(0, 10);
const monthName = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Use a fixed page size so changing fonts or devices leaves past totals intact.
const wordsPerPage = 250;

function value(metric: Metric, words: number, ms: number, known: number | null) {
  switch (metric) {
    case 'pages': return words / wordsPerPage;
    case 'words': return words;
    case 'time': return ms;
    case 'known': return known;
  }
}

// Days arrive newest first. A time zone change can put the most recent
// reading session on tomorrow's date, but today's known count is always valid.
function firstTrackedDate(days: Day[], today: string) {
  const first = days.at(-1)?.day;
  return first && first < today ? first : today;
}

export function chartSeries(days: Day[], today: string, known: number, view: ChartView) {
  const earliest = firstTrackedDate(days, today);
  const monthly = view.range === 'all';
  const start = monthly ? earliest : iso(Date.parse(today) - (Number(view.range) - 1) * dayMs);
  let next = 0;
  let balance = known;
  let words = 0;
  let ms = 0;

  // Walk the calendar even when there are no records for a whole month.
  const points = [];
  let to = today;
  while (to >= start) {
    const boundary = monthly ? to.slice(0, 7) + '-01' : to;
    const from = boundary < start ? start : boundary;
    let periodWords = 0;
    let periodMs = 0;
    let change = 0;
    while (next < days.length && days[next]!.day >= from) {
      const entry = days[next++]!;
      if (entry.day > to) continue;
      periodWords += entry.words;
      periodMs += entry.milliseconds;
      change += entry.change;
    }
    // The line shows the closing balance before we undo this period's changes.
    const amount = value(view.metric, periodWords, periodMs, to >= earliest ? balance : null);
    words += periodWords;
    ms += periodMs;
    balance -= change;
    points.push({ from, to, amount, change });
    to = iso(Date.parse(from) - dayMs);
  }
  return { points: points.reverse(), monthly, total: value(view.metric, words, ms, known), change: known - balance };
}

export function periodSummary(days: Day[], today: string) {
  // The server already chose the reader's local dates. UTC arithmetic keeps
  // adjacent calendar dates a day apart across daylight saving changes.
  const now = new Date(today);
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const end = now.getTime();
  const monday = end - ((now.getUTCDay() + 6) % 7) * dayMs;
  const first = Date.UTC(year, month, 1);
  const previous = Date.UTC(year, month - 1, 1);
  const earlier = Date.UTC(year, month - 2, 1);
  const periods = [
    { label: 'Today', start: end, end },
    { label: 'Yesterday', start: end - dayMs, end: end - dayMs },
    { label: 'This week', detail: 'Mon, ' + shortDate.format(monday), start: monday, end },
    { label: 'This month', detail: monthName.format(first), start: first, end },
    { label: 'Last month', detail: monthName.format(previous), start: previous, end: first - dayMs },
    { label: monthName.format(earlier) + ' ' + new Date(earlier).getUTCFullYear(),
      start: earlier, end: previous - dayMs },
    { label: 'This year', detail: String(year), start: Date.UTC(year, 0, 1), end },
    { label: 'All time', start: Date.parse(firstTrackedDate(days, today)), end },
  ];

  return periods.map(period => {
    const from = iso(period.start);
    const to = iso(period.end);
    let words = 0;
    let ms = 0;
    let newWords = 0;
    for (const day of days) {
      if (day.day > to) continue;
      if (day.day < from) break;
      words += day.words;
      ms += day.milliseconds;
      newWords += day.change;
    }
    // Include inactive dates and the current day in each daily average.
    const dayCount = (period.end - period.start) / dayMs + 1;
    const measure = (total: number) => ({ total, average: total / dayCount });
    return {
      label: period.label,
      detail: period.detail,
      pages: measure(words / wordsPerPage),
      newWords: measure(newWords),
      time: measure(ms),
    };
  });
}

const numbers = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
const signed = new Intl.NumberFormat('en', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });

export function formatAmount(metric: Metric, amount: number | null, delta = false): string {
  if (amount === null) return '–';
  if (metric !== 'time') {
    if (amount !== 0 && Math.abs(amount) < 0.005) return amount < 0 ? '>-0.01' : '<0.01';
    return (delta ? signed : numbers).format(amount);
  }
  const seconds = Math.floor(amount / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h` + (minutes % 60 ? ` ${minutes % 60}m` : '');
  if (minutes > 0) return `${minutes}m` + (seconds % 60 ? ` ${seconds % 60}s` : '');
  return amount > 0 && seconds === 0 ? '<1s' : `${seconds}s`;
}

// Keep small changes visible even when the vocabulary already contains thousands of words.
export function chartScale(metric: Metric, points: ReturnType<typeof chartSeries>['points']) {
  const values = points.flatMap(p => p.amount ?? []);
  const high = Math.max(...values);
  const low = metric === 'known' ? Math.min(...values) : 0;
  const target = (high - low) / 4;
  let step: number;
  if (metric === 'time') {
    step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600]
      .map(s => s * 1000).find(ms => ms >= target) ?? Math.ceil(target / 3_600_000) * 3_600_000;
  } else {
    const minimum = metric === 'pages' ? (high ? 0.01 : 0.25) : 1;
    const unit = 10 ** Math.floor(Math.log10(Math.max(minimum, target)));
    step = [1, 2, 5, 10].map(n => n * unit).find(n => n >= Math.max(minimum, target))!;
  }
  const bottom = Math.max(0, Math.floor(low / step) - (low === high ? 2 : 0)) * step;
  const count = Math.max(low === high ? 4 : 2, Math.ceil((high - bottom) / step));
  return {
    ticks: Array.from({ length: count + 1 }, (_, i) => bottom + step * i),
    y: (n: number) => 100 - (n - bottom) / (count * step) * 100,
  };
}
