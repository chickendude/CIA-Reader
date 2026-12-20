import type { ProgressAnchor } from './progress-client.js';

export type Passage = { chapterIdx: number; first: number; last: number; words: number };
export type ReportProgress = (anchor: ProgressAnchor, visible: Passage[]) => void;

const IDLE_MS = 120_000;
const REPORT_MS = 15_000;
const MIN_PAGE_MS = 2000;
const MIN_WORD_MS = 60;

// The resume position can jump on a chapter link, search, or reflow. Only count
// words from a viewport the reader actually visited.
export class ReadingActivity {
  private visible: Passage[] = [];
  private pending: Passage[] = [];
  private since: number | null = null;
  private lastInput = 0;
  private viewMs = 0;
  private lastSample = 0;

  constructor(private readonly textId: string) {}

  private sample() {
    const now = Date.now();
    if (this.since !== null) {
      this.viewMs += Math.max(0, Math.min(now, this.lastInput + IDLE_MS) - this.lastSample);
    }
    this.lastSample = now;
  }

  show(passages: Passage[], scrolling: boolean) {
    this.sample();
    const next = passages[0];
    const previous = this.visible[0];
    const forward = next && previous && (next.chapterIdx > previous.chapterIdx ||
      (next.chapterIdx === previous.chapterIdx && next.first >= previous.first));
    if (scrolling && forward) {
      // Charge only the part of the old viewport that passed above the screen.
      // A scrollbar jump cannot fill in the gap between two distant positions.
      const last = next.chapterIdx === previous.chapterIdx
        ? Math.min(previous.last, next.first - 1) : previous.last;
      if (last >= previous.first) {
        const fraction = (last - previous.first + 1) / (previous.last - previous.first + 1);
        const needed = Math.max(100, MIN_WORD_MS * previous.words * fraction);
        if (this.viewMs >= needed) this.add({ ...previous, last });
        this.viewMs = last === previous.last ? 0 : Math.max(0, this.viewMs - needed);
      }
    } else {
      this.viewMs = 0;
    }
    this.visible = passages;
  }

  async turn(finish = false) {
    this.sample();
    // Ignore rapid flips. Allow fast reading up to 1,000 words per minute,
    // with a two-second minimum on short pages. Finish is an explicit action.
    const words = this.visible.reduce((sum, p) => sum + p.words, 0);
    if (finish || this.viewMs >= Math.max(MIN_PAGE_MS, words * MIN_WORD_MS)) {
      for (const passage of this.visible) this.add(passage);
    }
    this.visible = [];
    this.viewMs = 0;
    // A fast series of skipped pages needs only the periodic time report.
    if (!finish && !this.pending.length) return true;
    return this.flush();
  }

  private add(passage: Passage) {
    const tail = this.pending.at(-1);
    if (tail && tail.chapterIdx === passage.chapterIdx && passage.first <= tail.last + 1
      && passage.first >= tail.first && passage.last - tail.first <= 20_000) {
      tail.last = Math.max(tail.last, passage.last);
    } else {
      this.pending.push({ ...passage });
    }
  }

  private async flush() {
    this.sample();
    const now = Date.now();
    const end = this.since === null ? now : Math.min(now, this.lastInput + IDLE_MS);
    const start = this.since ?? end;
    if (this.since !== null) this.since = now >= this.lastInput + IDLE_MS ? null : end;
    if (end <= start && !this.pending.length) return true;
    const passages = this.pending;
    this.pending = [];
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    // A turn can coincide with a timer tick. A one-millisecond overlap unions
    // with the previous interval and lets the turn carry its words.
    const intervalStart = Math.max(end - IDLE_MS, Math.min(start, end - 1));
    const send = async (batch: Passage[]) => {
      const body = JSON.stringify({
        textId: this.textId, timeZone, start: intervalStart, end,
        passages: batch.map(({ chapterIdx, first, last }) => ({ chapterIdx, first, last })),
      });
      const post = () => fetch('/api/v1/me/reading', {
        method: 'POST', headers: { 'content-type': 'application/json' }, keepalive: true, body,
      });
      // Both time and positions are unions, so replaying a lost response is safe.
      let response = await post().catch(() => null);
      if (!response || response.status >= 500) response = await post().catch(() => null);
      if (!response?.ok) this.pending.push(...batch);
      return !!response?.ok;
    };
    const requests = [];
    do {
      requests.push(send(passages.splice(0, 100)));
    } while (passages.length);
    return (await Promise.all(requests)).every(Boolean);
  }

  start() {
    const pause = () => {
      void this.flush();
      this.since = null;
    };
    const resume = () => {
      if (document.hidden || !document.hasFocus()) return;
      const now = Date.now();
      if (now - this.lastInput >= IDLE_MS) void this.flush();
      if (this.since === null) this.lastSample = this.since = now;
      this.lastInput = now;
    };
    const visibility = () => document.hidden ? pause() : resume();
    const events = ['focus', 'pageshow', 'pointerdown', 'keydown', 'wheel', 'touchmove', 'scroll'];
    for (const event of events) window.addEventListener(event, resume, { passive: true });
    window.addEventListener('blur', pause);
    window.addEventListener('pagehide', pause);
    document.addEventListener('visibilitychange', visibility);
    const timer = window.setInterval(() => this.flush(), REPORT_MS);
    resume();
    return () => {
      window.clearInterval(timer);
      for (const event of events) window.removeEventListener(event, resume);
      window.removeEventListener('blur', pause);
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', visibility);
      pause();
    };
  }
}
