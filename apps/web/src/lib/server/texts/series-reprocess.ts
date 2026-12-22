import { error } from '@sveltejs/kit';
import { isSupportedLanguage, type LanguageCode } from '@ciareader/shared-types';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import { mediaTypes } from '$lib/library/media';
import { db, schema } from '../db';
import type { User } from '../db/schema';
import { isModerator } from '../dictionary/permissions';
import { queueReprocessTexts, reprocessProgress } from './bulk-reprocess';
import { seriesGroups } from './library';
import { reviewSelection, reviewSeries } from './review-series';

export const seriesRequest = z.union([
  z.object({
    series: z.string().trim().min(1).max(200),
    media: z.enum(mediaTypes),
    language: z.custom<LanguageCode>(value => typeof value === 'string' && isSupportedLanguage(value)),
    catalog: z.enum(['personal', 'official']),
  }).strict(),
  z.object({ review: z.string().uuid(), language: z.enum(['hi', 'ru']), episode: z.string().uuid().optional() }).strict(),
]);

type Actor = Pick<User, 'id' | 'role'>;
type Target = z.infer<typeof seriesRequest>;

// The review picker keeps private and published series separate. Resolve the
// same group the viewer saw, without accepting a list of IDs from the browser.
async function seriesTexts(actor: Actor, target: Target) {
  if ('review' in target) {
    if (!isModerator(actor)) error(403, 'Staff access required');
    const groups = await reviewSeries(actor, target.language);
    const selection = reviewSelection(groups, target.review, target.episode ?? null);
    if (!selection?.reprocess) error(404, 'Series not found');
    return selection.textIds;
  }
  const [group] = (await seriesGroups({
    userId: actor.id, role: actor.role, language: target.language, series: target.series,
    mediaType: target.media, limit: 1, offset: 0,
  }, target.catalog === 'official' ? 'official' : { ownerId: actor.id })).cards;
  if (!group?.reprocess) error(404, 'Series not found');
  // Include failed titles and every chapter, even beyond the current page.
  return [...new Set(group.parts.flatMap(part => part.textIds))];
}

export async function reprocessSeries(actor: Actor, target: Target) {
  const ids = await seriesTexts(actor, target);
  if (!ids.length) error(409, 'This series has no texts to reprocess.');
  const t = schema.texts;
  const rows = await db.select({
    id: t.id, ownerId: t.ownerId, sourceType: t.sourceType, status: t.status,
  }).from(t).where(inArray(t.id, ids));
  if (rows.length !== ids.length || rows.some(row => actor.role !== 'admin' && row.ownerId !== actor.id))
    error(404, 'Series not found');

  // A second click during a long run must not restart the finished episodes.
  if (reprocessProgress(ids).remaining) return { dispatched: 0 };
  const byId = new Map(rows.map(row => [row.id, row]));
  const texts = ids.map(id => byId.get(id)!).filter(row => row.status !== 'processing');
  return { dispatched: queueReprocessTexts(texts).length };
}
