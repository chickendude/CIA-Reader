import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadingActivity } from './reading-activity.js';

const first = { chapterIdx: 0, first: 0, last: 199, words: 100 };
const range = { chapterIdx: 0, first: 0, last: 199 };
const next = { chapterIdx: 0, first: 200, last: 399, words: 100 };
const send = vi.fn<typeof fetch>();
let activity: ReadingActivity;
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  send.mockReset().mockResolvedValue(new Response());
  vi.stubGlobal('fetch', send);
  activity = new ReadingActivity('book');
  stop = activity.start();
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function reports() {
  return send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

describe('reading time and passages', () => {
  it('records time while stationary but counts words only on a forward turn', async () => {
    activity.show([first], false);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(reports()[0].passages).toEqual([]);
    await activity.turn();
    expect(reports()[1].passages).toEqual([range]);
    expect(send.mock.calls[1]?.[1]?.keepalive).toBe(true);
  });

  it('does not credit rapid flips, jumps or backward navigation', async () => {
    activity.show([first], false);
    await vi.advanceTimersByTimeAsync(800);
    await activity.turn();
    activity.show([next], false);
    await vi.advanceTimersByTimeAsync(8000);
    activity.show([first], false);
    await vi.advanceTimersByTimeAsync(2000);
    await activity.turn();
    expect(send).not.toHaveBeenCalled();
    stop();
    expect(reports().flatMap(r => r.passages)).toEqual([]);
  });

  it('counts only the visible final page on explicit completion', async () => {
    activity.show([first], false);
    activity.show([next], false);
    await activity.turn(true);
    expect(reports()[0].passages).toEqual([{ chapterIdx: 0, first: 200, last: 399 }]);
  });

  it('does not fill skipped gaps during scroll', async () => {
    activity.show([first], true);
    await vi.advanceTimersByTimeAsync(7000);
    activity.show([{ ...next, first: 300 }], true);
    await vi.advanceTimersByTimeAsync(5);
    activity.show([{ ...next, first: 350 }], true);
    stop();
    expect(reports().flatMap(r => r.passages)).toEqual([range]);
  });

  it('caps idle time, pauses on blur and resumes on focus', async () => {
    await vi.advanceTimersByTimeAsync(180_000);
    window.dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(1200);
    window.dispatchEvent(new Event('blur'));
    await vi.advanceTimersByTimeAsync(30_000);
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(500);
    window.dispatchEvent(new Event('pagehide'));
    expect(reports().reduce((sum, r) => sum + r.end - r.start, 0)).toBe(121_700);
  });

  it('retries a dropped response with the exact same interval', async () => {
    send.mockRejectedValueOnce(new Error('connection lost'));
    activity.show([first], false);
    await vi.advanceTimersByTimeAsync(8000);
    await activity.turn();
    expect(send).toHaveBeenCalledTimes(2);
    expect(reports()[0]).toEqual(reports()[1]);
  });
});
