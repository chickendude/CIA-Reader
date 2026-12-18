import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { readReviewFilter } from '$lib/dictionary/review-status';
import { requireUser } from '$lib/server/auth/require-user.js';
import { ContextChoiceError } from '$lib/server/texts/context-choices.js';
import { reviewAiQueue } from '$lib/server/texts/book-review.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async event => {
  const user = await requireUser(event);
  if (!z.string().uuid().safeParse(event.params.id).success) throw error(404, 'Book not found');
  const params = event.url.searchParams;
  try {
    const checks = await reviewAiQueue(event.params.id, user, (params.get('q') ?? '').slice(0, 200),
      readReviewFilter(params.get('status')));
    return json(checks, { headers: { 'cache-control': 'private, no-store' } });
  } catch (e) {
    if (e instanceof ContextChoiceError) throw error(e.status, e.message);
    throw e;
  }
};
