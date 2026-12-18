import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { requireUser } from '$lib/server/auth/require-user';
import { previewRussianMerge } from '$lib/server/texts/russian-merges';
import { confirmWordMerge, undoWordMerge } from '$lib/server/texts/dictionary-analysis';
import type { RequestHandler } from './$types';

const selection = z.object({
  first: z.number().int().nonnegative(),
  last: z.number().int().positive(),
  lemmaId: z.string().uuid(),
  surface: z.string().min(1),
});

const position = z.string().regex(/^\d{1,9}$/).transform(Number);
const preview = z.object({ first: position, last: position.nullable(), after: position.nullable() });

export const GET: RequestHandler = async event => {
  const actor = await requireUser(event);
  if (!z.string().uuid().safeParse(event.params.id).success) error(404, 'Chapter not found');
  const params = event.url.searchParams;
  const input = preview.safeParse({ first: params.get('first'), last: params.get('last'), after: params.get('after') });
  if (!input.success) error(400, 'Invalid word position');
  const { first, last, after } = input.data;
  if ((last !== null && (last <= first || after !== null)) || (after !== null && after < first))
    error(400, 'Invalid word range');
  const end = last === null ? { after: after ?? first } : { last };
  const step = await previewRussianMerge(event.params.id, first, end, actor);
  // Older clients request a pair and expect only the list of entries.
  const pairOnly = last === null && after === null;
  if (!pairOnly && !step) error(409, 'These words can no longer be merged. Refresh the page.');
  return json(pairOnly ? step?.matches ?? [] : step, {
    headers: { 'cache-control': 'private, no-store' },
  });
};

const changeMerge: RequestHandler = async (event) => {
  const actor = await requireUser(event);
  if (!z.string().uuid().safeParse(event.params.id).success) error(404, 'Chapter not found');
  const input = selection.safeParse(await event.request.json().catch(() => null));
  if (!input.success) error(400, 'Invalid merge selection');
  const change = event.request.method === 'DELETE' ? undoWordMerge : confirmWordMerge;
  await change(event.params.id, input.data, actor);
  return json({ saved: true });
};

export { changeMerge as POST, changeMerge as DELETE };
