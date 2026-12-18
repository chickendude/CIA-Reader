import { error } from '@sveltejs/kit';
import type { DeckOptions, DeckScope } from '../../library/study-deck.js';
import { buildApkg, type AnkiCard } from '../anki.js';
import { readBookPercent } from './book-comparison.js';

export function knownBookParam(params: URLSearchParams) {
  const id = params.get('knownBook');
  return id ? { id, coverage: readBookPercent(params.get('knownCoverage')) } : undefined;
}

export function deckOptions(params: URLSearchParams): DeckOptions {
  const scope = params.get('scope') ?? 'unknown';
  if (!['target', 'unknown', 'learning', 'all'].includes(scope)) throw error(400, 'Invalid vocabulary selection');
  const minOccurrences = Number(params.get('minOccurrences') ?? 1);
  if (!Number.isSafeInteger(minOccurrences) || minOccurrences < 1) {
    throw error(400, 'Enter a whole number of 1 or more.');
  }
  const target = Number(params.get('target') ?? 98);
  if (target <= 0 || target > 100 || !Number.isInteger(target * 10)) {
    throw error(400, 'Enter a target from 0.1 to 100 with up to one decimal place.');
  }
  return {
    scope: scope as DeckScope, target, minOccurrences, includeStudied: params.get('includeStudied') === '1',
    ignoreProper: params.get('ignoreProper') === '1', ignoreLoans: params.get('ignoreLoans') === '1',
  };
}

export async function deckDownload(title: string, cards: AnkiCard[]) {
  if (!cards.length) throw error(404, 'No words match this selection');
  const deck = await buildApkg(`Parhiba::${title}`, cards);
  const filename = `${title.replace(/[^\p{L}\p{M}\p{N}\-_., ]/gu,'').trim() || 'Vocabulary'}.apkg`;
  return new Response(deck as unknown as BodyInit, { headers: {
    'content-type': 'application/octet-stream',
    'content-disposition': `attachment; filename="vocabulary.apkg"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'cache-control': 'private, no-store',
  } });
}
