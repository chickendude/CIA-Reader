// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProgressNotAccessibleError } from '$lib/server/texts/progress.js';
import { POST } from './+server.js';

const { recordReading, requireUser } = vi.hoisted(() => ({
  recordReading: vi.fn(),
  requireUser: vi.fn(),
}));
vi.mock('$lib/server/auth/require-user.js', () => ({ requireUser }));
vi.mock('$lib/server/reading-activity.js', async (original) => ({
  ...await original<typeof import('$lib/server/reading-activity.js')>(),
  recordReading,
}));

const report = {
  textId: randomUUID(), timeZone: 'UTC', start: Date.now() - 15000, end: Date.now(),
  passages: [{ chapterIdx: 0, first: 2, last: 12 }],
};

async function post(body: unknown) {
  return POST({
    request: new Request('https://example.com/api/v1/me/reading', {
      method: 'POST', body: JSON.stringify(body),
    }),
  } as Parameters<typeof POST>[0]);
}

beforeEach(() => {
  recordReading.mockReset();
  requireUser.mockReset().mockResolvedValue({ id: 'reader' });
});

it('uses the session account and strips client totals and language', async () => {
  const response = await post({ ...report, userId: 'another', language: 'ru', wordsRead: 1000 });
  expect(response.status).toBe(204);
  expect(recordReading).toHaveBeenCalledWith('reader', report);
});

it('refuses anonymous, invalid and inaccessible reports', async () => {
  requireUser.mockRejectedValueOnce({ status: 401 });
  await expect(post(report)).rejects.toMatchObject({ status: 401 });
  await expect(post({ ...report, end: report.start })).rejects.toMatchObject({ status: 400 });
  expect(recordReading).not.toHaveBeenCalled();
  recordReading.mockRejectedValueOnce(new ProgressNotAccessibleError());
  await expect(post(report)).rejects.toMatchObject({ status: 404 });
});
