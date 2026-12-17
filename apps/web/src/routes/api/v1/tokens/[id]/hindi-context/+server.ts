import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import { requireUser } from '$lib/server/auth/require-user.js';
import { ContextChoiceError, saveContextChoice } from '$lib/server/texts/context-choices.js';
import { loadChapterTokens } from '$lib/server/texts/tokens.js';
import type { RequestHandler } from './$types';

const input = z.object({
  selectedLemmaIds: z.array(z.string().uuid()).max(64),
  sourceEnd: z.number().int().positive().optional(),
  expectedVersion: z.string().length(64),
});
export const PATCH: RequestHandler = async (event) => {
  const user = await requireUser(event);
  if (!z.string().uuid().safeParse(event.params.id).success) throw error(404, 'Word not found');
  const parsed = input.safeParse(await event.request.json().catch(() => null));
  if (!parsed.success) throw error(400, 'Invalid selection');
  try {
    const { chapterId, textId } = await saveContextChoice(
      event.params.id,
      parsed.data.selectedLemmaIds,
      parsed.data.expectedVersion,
      user,
      undefined,
      parsed.data.sourceEnd,
    );
    const token = (await loadChapterTokens(chapterId, user.id, textId))?.find(
      (t) => t.id === event.params.id,
    );
    return json({ token });
  } catch (e) {
    if (e instanceof ContextChoiceError) throw error(e.status, e.message);
    throw e;
  }
};
