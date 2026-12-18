import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import BookStudyDeck from './BookStudyDeck.svelte';
import { readDeckPreferences } from '$lib/library/deck-preferences';
import type { StudyBand } from '$lib/library/study-deck';

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const bands: StudyBand[] = [
  { status: 'known', frequency: 4, matches: 4, entries: 1, proper: false, loan: false },
  { status: 'learning', frequency: 2, matches: 2, entries: 1, proper: false, loan: false },
  { status: 'unknown', frequency: 1, matches: 2, entries: 2, proper: false, loan: false },
  { status: 'unknown', frequency: 1, matches: 1, entries: 2, proper: false, loan: false },
];

const props = {
  book: { id: null, language: 'ru' }, books: [], bands, userId: 'reader', series: true,
  query: { series: 'Example', parts: '1-20', media: 'podcast', language: 'ru', catalog: 'personal' },
};

it('uses the same minimum and selection for the count, word preview and download', async () => {
  const fetch = vi.fn<(url: string) => Promise<Response>>(async () => Response.json({ words: [], total: 0 }));
  vi.stubGlobal('fetch', fetch);
  const view = render(BookStudyDeck, props);
  expect(screen.getAllByRole('radio')).toHaveLength(2);
  expect(screen.queryByText('Word occurrence')).toBeNull();
  await fireEvent.input(screen.getByRole('spinbutton', { name: /Target coverage/ }), { target: { value: '70' } });
  expect(screen.getByText('1 card')).toBeTruthy();
  await fireEvent.click(screen.getByRole('radio', { name: 'Occurrence' }));
  expect(screen.queryByRole('spinbutton', { name: /Target coverage/ })).toBeNull();
  const minimum = screen.getByRole('spinbutton', { name: 'Minimum word occurrences' });
  await fireEvent.input(minimum, { target: { value: '2' } });
  expect(screen.getByText('2 cards')).toBeTruthy();
  expect(screen.queryByText(/% coverage/)).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Include known and learning words' }));
  expect(screen.getByText('4 cards')).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'View words' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  const preview = new URL(fetch.mock.calls[0]![0], 'http://localhost').searchParams;
  const form = new FormData(view.container.querySelector('form')!);
  const expected = { ...props.query, scope: 'unknown', minOccurrences: '2', includeStudied: '1' };
  expect(Object.fromEntries(form)).toEqual(expected);
  expect(preview.has('target')).toBe(false);
  expect(Object.fromEntries(preview)).toMatchObject(expected);

  await fireEvent.click(screen.getByRole('radio', { name: 'Coverage' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  const coverage = new URL(fetch.mock.calls[1]![0], 'http://localhost').searchParams;
  expect(coverage.has('minOccurrences')).toBe(false);
  expect(coverage.get('target')).toBe('70');
  expect(Object.fromEntries(new FormData(view.container.querySelector('form')!)))
    .toEqual({ ...props.query, scope: 'target', target: '70', includeStudied: '1' });
});

it('validates only the active mode and disables export for an empty selection', async () => {
  render(BookStudyDeck, props);
  await fireEvent.input(screen.getByRole('spinbutton', { name: /Target coverage/ }), { target: { value: '' } });
  await fireEvent.click(screen.getByRole('radio', { name: 'Occurrence' }));
  const minimum = screen.getByRole('spinbutton', { name: 'Minimum word occurrences' });
  const download = screen.getByRole('button', { name: 'Download Anki deck' }) as HTMLButtonElement;
  expect(screen.getByText('4 cards')).toBeTruthy();
  for (const value of ['0', '1.5', '', '3']) {
    await fireEvent.input(minimum, { target: { value } });
    expect(download.disabled).toBe(true);
  }
  expect(screen.getByText('0 cards')).toBeTruthy();
  await fireEvent.input(minimum, { target: { value: '2' } });
  expect(download.disabled).toBe(false);
});

it('reuses the last valid settings across exports for the same reader and language', async () => {
  const first = render(BookStudyDeck, props);
  await fireEvent.input(screen.getByRole('spinbutton', { name: /Target coverage/ }), { target: { value: '94.5' } });
  await fireEvent.click(screen.getByRole('radio', { name: 'Occurrence' }));
  const minimum = screen.getByRole('spinbutton', { name: 'Minimum word occurrences' });
  await fireEvent.input(minimum, { target: { value: '2' } });
  await fireEvent.input(minimum, { target: { value: '' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Include known and learning words' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Ignore proper nouns' }));
  first.unmount();

  for (const other of [{ ...props, userId: 'other' }, { ...props, book: { ...props.book, language: 'hi' } }]) {
    const view = render(BookStudyDeck, other);
    expect(screen.getByRole('radio', { name: 'Coverage', checked: true })).toBeTruthy();
    expect(screen.getByDisplayValue('98')).toBeTruthy();
    view.unmount();
  }

  const next = render(BookStudyDeck, { ...props, series: false, query: { text: 'another' } });
  expect(screen.getByRole('radio', { name: 'Occurrence', checked: true })).toBeTruthy();
  expect(Object.fromEntries(new FormData(next.container.querySelector('form')!))).toEqual({
    text: 'another', scope: 'unknown', minOccurrences: '2', includeStudied: '1', ignoreProper: '1',
  });
  await fireEvent.click(screen.getByRole('radio', { name: 'Coverage' }));
  expect(screen.getByDisplayValue('94.5')).toBeTruthy();
});

it('keeps the controls usable when storage is unavailable', async () => {
  vi.stubGlobal('localStorage', undefined);
  render(BookStudyDeck, props);
  await fireEvent.click(screen.getByRole('radio', { name: 'Occurrence' }));
  expect(screen.getByRole('spinbutton', { name: 'Minimum word occurrences' })).toBeTruthy();
});

it('applies a saved comparison only where that book is available', async () => {
  const books = [{ id: 'other', title: 'Other book' }];
  const first = render(BookStudyDeck, { ...props, books });
  await fireEvent.change(screen.getByRole('combobox'), { target: { value: 'other' } });
  await fireEvent.input(screen.getByRole('spinbutton', { name: /Known coverage/ }), { target: { value: '80' } });
  first.unmount();
  const unavailable = render(BookStudyDeck, props);
  expect(screen.queryByRole('spinbutton', { name: /Known coverage/ })).toBeNull();
  expect(screen.getByText('4 cards')).toBeTruthy();
  unavailable.unmount();
  const next = render(BookStudyDeck, { ...props, books });
  expect(Object.fromEntries(new FormData(next.container.querySelector('form')!)))
    .toMatchObject({ knownBook: 'other', knownCoverage: '80' });
});

it('keeps the mode and numeric settings supplied on first render', async () => {
  const preferences = readDeckPreferences(JSON.stringify({
    scope: 'unknown', target: 95.5, minOccurrences: 2, ignoreProper: true,
  }), 'ru');
  render(BookStudyDeck, { ...props, preferences });
  expect(screen.getByRole('radio', { name: 'Occurrence', checked: true })).toBeTruthy();
  expect(screen.getByDisplayValue('2')).toBe(screen.getByRole('spinbutton', { name: 'Minimum word occurrences' }));
  expect(screen.queryByText('Word occurrence')).toBeNull();
  expect(screen.getByText('2 cards')).toBeTruthy();
  await fireEvent.click(screen.getByRole('radio', { name: 'Coverage' }));
  expect(screen.getByDisplayValue('95.5')).toBe(screen.getByRole('spinbutton', { name: 'Target coverage (%)' }));
  expect(screen.queryByText('Target coverage')).toBeNull();
});
