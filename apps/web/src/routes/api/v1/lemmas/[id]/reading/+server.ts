import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { loadHeadwordReading } from '$lib/server/dictionary/lemma-forms.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params }) => {
  if (!z.string().uuid().safeParse(params.id).success) error(400, 'Invalid lemma id');
  const reading = await loadHeadwordReading(params.id);
  if (!reading) error(404, 'Lemma not found');
  return json(reading, {
    headers: { 'cache-control': reading.romanization ? 'private, max-age=300' : 'no-store' },
  });
};
