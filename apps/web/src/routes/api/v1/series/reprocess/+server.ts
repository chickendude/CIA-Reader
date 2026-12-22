import { json } from '@sveltejs/kit';
import { requireUser } from '$lib/server/auth/require-user.js';
import { reprocessSeries, seriesRequest } from '$lib/server/texts/series-reprocess.js';
import { parseJson } from '../../auth/_helpers.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
  const actor = await requireUser(event);
  const target = await parseJson(event.request, seriesRequest);
  return json(await reprocessSeries(actor, target), { status: 202 });
};
