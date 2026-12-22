// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { contextPassage, suggestContext } from './context-ai.js';
it('marks the exact occurrence when the word is repeated', () => {
  expect(
    contextPassage(
      [
        { idx: 0, surface: 'एक' },
        { idx: 1, surface: ' ' },
        { idx: 2, surface: 'एक' },
      ],
      2,
    ),
  ).toBe('एक 【एक】');
});

it('keeps at most 150 characters of whole tokens on each side of the target', () => {
  const nearby = 'дерево '.repeat(21);
  const tokens = ['далеко ', nearby, 'стали', nearby, 'далеко'].map((surface, idx) => ({
    surface, idx,
  }));
  expect(contextPassage(tokens, 2)).toBe(`${nearby}【стали】${nearby}`);
  expect(contextPassage(tokens, 5)).toBe('');
});

const input = {
  surface: 'एक',
  context: 'अध्याय - एक',
  candidates: [
    { id: 'number', lemma: 'एक', pos: 'NUM', definition: 'one (1), a' },
    { id: 'adjective', lemma: 'एक', pos: 'ADJ', definition: 'sole, only; united' },
  ],
};
function response(value: unknown) {
  return vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] })),
    );
}
it('keeps supported AI suggestions distinct from human confirmation', async () => {
  const fetchImpl = response({
    outcome: 'selected',
    entryIds: [1],
    reason: 'The chapter number.',
  });
  const result = await suggestContext('hi', input, {
    apiKey: 'test',
    model: 'test-model',
    fetchImpl,
  });
  expect(result).toEqual({
    outcome: 'selected',
    entryIds: ['number'],
    reason: 'The chapter number.',
    model: 'test-model',
  });
  const request = JSON.parse(fetchImpl.mock.calls[0]![1].body);
  expect(request.messages[0].content).toContain('Hindi dictionary');
  expect(request.messages[0].content).toContain('Write the reason in English for every outcome.');
  expect(request).not.toHaveProperty('reasoning_effort');
  expect(JSON.parse(request.messages[1].content)).toEqual({
    ...input,
    candidates: input.candidates.map((candidate, index) => ({ ...candidate, id: index + 1 })),
  });
});
it('asks for a Russian reading with the grammatical details of the supplied entries', async () => {
  const fetchImpl = response({ outcome: 'selected', entryIds: ['2'], reason: 'Material after из.' });
  const passage = {
    surface: 'стали',
    context: 'Они стали читать. Мост сделан из 【стали】.',
    candidates: [
      { id: 'become', lemma: 'стать', pos: 'VERB', aspect: 'perfective' as const, definition: 'become' },
      { id: 'steel', lemma: 'сталь', pos: 'NOUN', gender: 'feminine' as const, definition: 'steel' },
    ],
  };
  const result = await suggestContext('ru', passage, { apiKey: 'test', fetchImpl });
  const request = JSON.parse(fetchImpl.mock.calls[0]![1].body);
  expect(request.messages[0].content).toContain('Russian dictionary');
  expect(request.messages[0].content).toContain('Write the reason in English for every outcome.');
  expect(request).toMatchObject({ model: 'gpt-6-luna', reasoning_effort: 'medium' });
  expect(result.model).toBe('gpt-6-luna');
  expect(JSON.parse(request.messages[1].content)).toEqual({
    ...passage,
    candidates: [{ ...passage.candidates[0], id: 1 }, { ...passage.candidates[1], id: 2 }],
  });
  expect(result.entryIds).toEqual(['steel']);
});
it('records competing entries as uncertain without picking either', async () => {
  const options = {
    apiKey: 'test',
    fetchImpl: response({ outcome: 'selected', entryIds: [1, 2], reason: 'Both readings fit.' }),
  };
  expect(await suggestContext('hi', input, options)).toMatchObject({
    outcome: 'uncertain', entryIds: [], reason: 'Both readings fit.',
  });
});
it.each([0, 3, 'number', 'invented'])('rejects unsupported candidate %s', async (id) => {
  await expect(
    suggestContext('hi', input, {
      apiKey: 'test',
      fetchImpl: response({ outcome: 'selected', entryIds: [id], reason: '' }),
    }),
  ).rejects.toThrow('unsupported');
});
it('accepts explicit abstentions', async () => {
  expect(
    (
      await suggestContext('hi', input, {
        apiKey: 'test',
        fetchImpl: response({ outcome: 'uncertain', entryIds: [], reason: 'Not enough context.' }),
      })
    ).outcome,
  ).toBe('uncertain');
});
