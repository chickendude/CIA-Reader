import { LANGUAGES, type LanguageCode } from '@ciareader/shared-types';
import type { Collection } from './db/schema.js';
import { nlpClient } from './nlp-client.js';

type CollectionSummary = {
  collection: Pick<Collection, 'id' | 'language' | 'mediaType' | 'title' | 'englishTitle' | 'romanizedTitle'>;
};

export async function collectionSearchOptions(owned: CollectionSummary[], language: LanguageCode) {
  const options = owned
    .filter(({ collection }) => collection.language === language)
    .map(({ collection: { id, title, mediaType, englishTitle, romanizedTitle } }) => ({
      id, title, mediaType, englishTitle: englishTitle ?? '', romanizedTitle: romanizedTitle ?? '',
    }));

  // Older collections have only a native title. Generate missing readings
  // together, keeping the owner's spelling whenever they supplied one.
  if (!LANGUAGES[language].defaultRomanization) return options;
  const missing = options.filter(({ title, romanizedTitle }) =>
    !romanizedTitle && /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(title),
  );
  if (missing.length) {
    try {
      const { romanizations } = await nlpClient.romanize(
        language, missing.map(({ title }) => title), AbortSignal.timeout(1500),
      );
      missing.forEach((option, i) => { option.romanizedTitle = romanizations[i] ?? ''; });
    } catch {
      // Saved titles remain searchable when the romanizer is offline.
    }
  }
  return options;
}
