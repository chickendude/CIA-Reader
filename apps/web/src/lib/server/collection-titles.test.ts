// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { collectionSearchOptions } from './collection-titles.js';
import { nlpClient } from './nlp-client.js';

vi.mock('./nlp-client.js', () => ({ nlpClient: { romanize: vi.fn() } }));

const collection = {
  id: '1', language: 'hi' as const, mediaType: 'movie' as const, title: 'भारत', englishTitle: 'India', romanizedTitle: null,
};

it('generates missing readings together for the selected language and preserves saved spellings', async () => {
  vi.mocked(nlpClient.romanize).mockResolvedValueOnce({ romanizations: ['bhārat', 'ghar'] });
  const options = await collectionSearchOptions([
    { collection },
    { collection: { ...collection, id: '2', title: 'घर' } },
    { collection: { ...collection, id: '3', title: 'हिन्दी', romanizedTitle: 'Hindee' } },
    { collection: { ...collection, id: '4', title: 'Stories' } },
    { collection: { ...collection, id: '5', language: 'ru', title: 'Сказки' } },
  ], 'hi');
  expect(nlpClient.romanize).toHaveBeenCalledWith('hi', ['भारत', 'घर'], expect.any(AbortSignal));
  expect(options.map((item) => item.romanizedTitle)).toEqual(['bhārat', 'ghar', 'Hindee', '']);
});

it('keeps saved titles searchable if romanization fails', async () => {
  vi.mocked(nlpClient.romanize).mockRejectedValueOnce(new Error('Offline'));
  await expect(collectionSearchOptions([{ collection }], 'hi')).resolves.toEqual([
    { id: '1', mediaType: 'movie', title: 'भारत', englishTitle: 'India', romanizedTitle: '' },
  ]);
});
