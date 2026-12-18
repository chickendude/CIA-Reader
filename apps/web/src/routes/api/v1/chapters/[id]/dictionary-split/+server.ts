import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { requireUser } from '$lib/server/auth/require-user';
import { setDictionarySplit } from '$lib/server/texts/dictionary-analysis';
import type { RequestHandler } from './$types';

const selection = z.object({
  first: z.number().int().nonnegative(),
  last: z.number().int().positive(),
  surface: z.string().min(1),
  separated: z.boolean(),
});

export const PATCH: RequestHandler = async event => {
  const actor = await requireUser(event);
  if (!z.string().uuid().safeParse(event.params.id).success) error(404, 'Chapter not found');
  const input = selection.safeParse(await event.request.json().catch(() => null));
  if (!input.success) error(400, 'Invalid phrase selection');
  const { first, last, surface, separated } = input.data;
  await setDictionarySplit(event.params.id, first, last, surface, separated, actor);
  return json({ saved: true });
};
