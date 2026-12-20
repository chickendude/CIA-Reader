import { error } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth/require-user.js';
import { readingReport, recordReading } from '$lib/server/reading-activity.js';
import { ProgressNotAccessibleError } from '$lib/server/texts/progress.js';
import { parseJson } from '../../auth/_helpers.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
  const user = await requireUser(event);
  const report = await parseJson(event.request, readingReport);
  try {
    await recordReading(user.id, report);
  } catch (err) {
    if (err instanceof ProgressNotAccessibleError) throw error(404, err.message);
    throw err;
  }
  return new Response(null, { status: 204 });
};
