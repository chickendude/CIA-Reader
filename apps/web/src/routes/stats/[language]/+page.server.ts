import { error, redirect } from '@sveltejs/kit';
import { isSupportedLanguage } from '@ciareader/shared-types';
import { getActivityCounts } from '$lib/server/learning-stats.js';
import { dailyActivity, validTimeZone } from '$lib/server/reading-activity.js';
import { readChartView } from './activity';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals, url, cookies }) => {
  if (!locals.user) {
    throw redirect(303, `/login?next=${encodeURIComponent(url.pathname)}`);
  }
  const { language } = params;
  if (!isSupportedLanguage(language)) {
    throw error(400, `Unsupported language '${language}'`);
  }

  const zone = cookies.get('reading_zone') ?? 'UTC';
  const timeZone = validTimeZone(zone) ? zone : 'UTC';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  const [stats, activity] = await Promise.all([
    getActivityCounts(locals.user.id, language),
    dailyActivity(locals.user.id, language, timeZone),
  ]);
  const viewKey = `stats_view_${locals.user.id}`;
  return {
    language,
    stats,
    activity,
    today,
    timeZone,
    viewKey,
    view: readChartView(cookies.get(viewKey)),
  };
};
