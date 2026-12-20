// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { load } from './+page.server';

const { getActivityCounts, dailyActivity } = vi.hoisted(() => ({
  getActivityCounts: vi.fn().mockResolvedValue({ knownCount: 12 }),
  dailyActivity: vi.fn().mockResolvedValue([]),
}));
vi.mock('$lib/server/reading-activity.js', async (original) => ({
  ...await original<typeof import('$lib/server/reading-activity.js')>(),
  dailyActivity,
}));
vi.mock('$lib/server/learning-stats.js', () => ({ getActivityCounts }));

const user = { id: 'user-1', role: 'user' as const };

function callLoad(language = 'hi', signedIn = true, zone = 'America/New_York') {
  const cookies: Record<string, string> = { reading_zone: zone, 'stats_view_user-1': 'time.7' };
  return load({
    params: { language },
    cookies: { get: (key: string) => cookies[key] },
    locals: { user: signedIn ? user : null },
    url: new URL('http://x/stats/' + language),
  } as unknown as Parameters<typeof load>[0]);
}

beforeEach(() => { vi.clearAllMocks(); });

describe('/stats/[language] loader', () => {
  it('loads only the signed-in reader’s totals, daily records, and saved view', async () => {
    const data = await callLoad();
    expect(getActivityCounts).toHaveBeenCalledWith(user.id, 'hi');
    expect(dailyActivity).toHaveBeenCalledWith(user.id, 'hi', 'America/New_York');
    expect(data).toMatchObject({
      stats: { knownCount: 12 }, activity: [], language: 'hi',
      viewKey: 'stats_view_user-1', view: { metric: 'time', range: '7' },
    });
    expect(data).not.toHaveProperty('texts');
    expect(data).not.toHaveProperty('collections');
  });

  it('falls back to UTC for an invalid time zone', async () => {
    await callLoad('hi', true, 'invalid');
    expect(dailyActivity).toHaveBeenCalledWith(user.id, 'hi', 'UTC');
  });

  it('rejects unsupported languages and redirects anonymous viewers before querying stats', async () => {
    await expect(callLoad('xx')).rejects.toMatchObject({ status: 400 });
    await expect(callLoad('hi', false)).rejects.toMatchObject({ status: 303, location: '/login?next=%2Fstats%2Fhi' });
    expect(getActivityCounts).not.toHaveBeenCalled();
    expect(dailyActivity).not.toHaveBeenCalled();
  });
});
