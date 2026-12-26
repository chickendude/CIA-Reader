import type { LanguageCode } from '@ciareader/shared-types';
import { localTitle, maxRomanizedTitle } from '../library/romanize-title.js';
import type { Collection } from './db/schema.js';
import { nlpClient } from './nlp-client.js';

type CollectionSummary = {
  collection: Partial<Pick<Collection, 'kind'>> & Pick<Collection, 'id' | 'language' | 'mediaType' | 'title' | 'englishTitle' | 'romanizedTitle'>;
};

export async function collectionSearchOptions(owned: CollectionSummary[], language: LanguageCode) {
  const options = owned
    .filter(({ collection }) => collection.language === language)
    .map(({ collection: { id, title, mediaType, englishTitle, romanizedTitle, kind } }) => ({
      id, title, mediaType, ...(kind === 'chapter_book' && { chapterBook: true }), englishTitle: englishTitle ?? '', romanizedTitle: romanizedTitle ?? '',
    }));

  // Older collections have only a native title. Generate missing readings
  // together, keeping the owner's spelling whenever they supplied one.
  const missing = options.filter(({ romanizedTitle }) => !romanizedTitle);
  const generated = await romanizeTitles(language, missing.map(item => item.title));
  for (const item of missing) item.romanizedTitle = generated.get(item.title) ?? '';
  return options;
}

// Keep distinct aliases only. Batch before opening a database transaction so a
// slow language service cannot hold up other writes to the library.
export async function romanizeTitles(language: LanguageCode, titles: string[]) {
  const readings = new Map<string, string>();
  const pending: string[] = [];
  function add(title: string, reading?: string | null) {
    const text = reading?.trim();
    if (text && text !== title && text.length <= maxRomanizedTitle) readings.set(title, text);
  }
  for (const title of new Set(titles)) {
    const reading = localTitle(language, title);
    if (reading === undefined) pending.push(title);
    else add(title, reading);
  }
  if (pending.length) {
    try {
      const { romanizations } = await nlpClient.romanize(language, pending, AbortSignal.timeout(2500));
      pending.forEach((title, i) => add(title, romanizations[i]));
    } catch {
      // Books remain usable if the language service is offline.
    }
  }
  return readings;
}

export async function romanizeTitle(language: LanguageCode, title: string) {
  return (await romanizeTitles(language, [title])).get(title) ?? null;
}
