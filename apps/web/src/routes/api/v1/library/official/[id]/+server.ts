import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { requireUser } from '$lib/server/auth/require-user.js';
import { deleteOfficialBook, OfficialBookError } from '$lib/server/texts/official.js';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = async (event) => {
  const user = await requireUser(event);
  const id = z.string().uuid().safeParse(event.params.id);
  if (!id.success) error(400, 'Invalid book id');
  try {
    await deleteOfficialBook(id.data, user.id);
    return json({ ok: true });
  } catch (e) {
    if (e instanceof OfficialBookError) error(e.status, e.message);
    throw e;
  }
};
