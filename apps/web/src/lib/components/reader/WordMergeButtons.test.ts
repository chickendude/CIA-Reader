import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import WordMergeButtons from './WordMergeButtons.svelte';

vi.mock('$lib/components/toast/toast-store.js', () => ({
  getToastStore: () => ({ pushToast: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('extends an unmatched preview and saves only the confirmed spelling', async () => {
  const partial = { first: 5, last: 8, surface: 'про. ду', joined: 'проду', canExtend: true, matches: [] };
  const span = { first: 5, last: 11, surface: 'про. ду. ло', joined: 'продуло' };
  const match = { ...span, lemmaId: 'verb', headword: 'проду́ть', pos: 'VERB', definition: null };
  const full = { ...span, canExtend: false, matches: [match] };
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json(partial))
    .mockResolvedValueOnce(Response.json(full))
    .mockResolvedValueOnce(Response.json(full))
    .mockResolvedValueOnce(Response.json({ saved: true }));
  vi.stubGlobal('fetch', request);
  const onSaved = vi.fn();
  const view = render(WordMergeButtons, { language: 'ru', chapterId: 'chapter', first: 5, onSaved });
  const extend = () => fireEvent.click(view.getByRole('button', { name: 'Merge with next word' }));
  const path = '/api/v1/chapters/chapter/word-merge';

  await extend();
  await view.findByText('про. ду → проду');
  expect(request).toHaveBeenLastCalledWith(path + '?first=5&after=5');
  await extend();
  await view.findByText('про. ду. ло → продуло');
  expect(request).toHaveBeenLastCalledWith(path + '?first=5&after=8');
  expect(view.getByRole('button', { name: 'Merge with next word' })).toHaveProperty('disabled', true);
  await fireEvent.click(view.getByRole('button', { name: 'Back' }));
  await view.findByText('про. ду → проду');
  expect(view.getByRole('button', { name: 'Merge with next word' })).toHaveProperty('disabled', false);
  expect(request).toHaveBeenCalledTimes(2);
  expect(onSaved).not.toHaveBeenCalled();

  await extend();
  await fireEvent.click(await view.findByRole('button', { name: /Merge as проду́ть/ }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(request).toHaveBeenLastCalledWith(path, expect.objectContaining({
    method: 'POST', body: JSON.stringify(match),
  }));
});
