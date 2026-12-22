import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { blankWorkshopWord, type Draft } from '$lib/dictionary/workshop';
import { workshop } from '$lib/dictionary/workshop-client';
import ReaderDictionaryEditor from './ReaderDictionaryEditor.svelte';
import type { ServerToken } from './types';

const { pushToast } = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock('$lib/components/toast/toast-store.js', () => ({ getToastStore: () => ({ pushToast }) }));
vi.mock(import('$lib/dictionary/workshop-client'), async original => ({ ...await original(), workshop: vi.fn() }));

const token: ServerToken = {
  id: 'missing',
  idx: 1,
  surface: 'खोजियों',
  isWord: true,
  isOov: true,
  lemmaId: null,
  isAmbiguous: false,
  romanization: null,
  features: {},
  candidates: [],
  status: 'unknown',
  numberForms: null,
  glossDefault: null,
  personalGloss: null,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('closes the empty sheet and shows a toast if the initial entry request fails', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.mocked(workshop).mockRejectedValueOnce(new Error('Dictionary request failed'));
  const onClose = vi.fn();
  render(ReaderDictionaryEditor, {
    language: 'hi', token, lemmaId: 'missing', headword: token.surface, sheet: true,
    onClose, onSaved: vi.fn(),
  });
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(pushToast).toHaveBeenCalledWith({ kind: 'error', message: 'Dictionary request failed' });
  expect(screen.queryByText('Dictionary request failed')).toBeNull();
});

it('keeps a new entry open when marking it as an English loan after editing its meaning', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const word = blankWorkshopWord(token.surface);
  const onSaved = vi.fn();
  vi.mocked(workshop).mockImplementation(async (action) => {
    if (action === 'patterns') return [];
    if (action === 'preview') return { forms: {} };
    return word;
  });
  render(ReaderDictionaryEditor, {
    language: 'hi', token, lemmaId: null, headword: token.surface, sheet: true,
    onClose: vi.fn(), onSaved,
  });

  const meaning = await screen.findByRole('textbox', { name: 'English meaning' });
  await fireEvent.input(meaning, { target: { value: 'seeker' } });
  const loan = screen.getByRole<HTMLInputElement>('checkbox', { name: 'English loan' });
  await fireEvent.click(loan);
  expect(loan.checked).toBe(true);
  expect(onSaved).not.toHaveBeenCalled();

  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ meaning: 'seeker', loan: true }),
  }, undefined, 'hi');
});

it('keeps the observed form and context when attaching it to an existing headword', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const existing = blankWorkshopWord('खोजी');
  Object.assign(existing.draft, {
    id: 'existing',
    version: 'v1',
    meaning: 'seeker; investigator',
    excerpts: [{ url: '', original: 'खोजी', english: 'seeker' }],
    paradigm: 'noun_m_ii',
  });
  const saved = vi.fn();
  vi.mocked(workshop).mockImplementation(async (action, fields) => {
    if (action === 'patterns') return [];
    if (action === 'search')
      return [{ id: 'existing', lemma: 'खोजी', pos: 'NOUN', meaning: 'seeker' }];
    if (action === 'preview') {
      const draft = fields.draft as Draft;
      return { forms: Object.fromEntries([draft.lemma, ...draft.other].map((form) => [form, []])) };
    }
    if (action === 'save') existing.draft = JSON.parse(JSON.stringify(fields.draft));
    return existing;
  });

  const props = {
    language: 'hi' as const,
    token,
    chapterTokens: [
      { ...token, idx: 0, surface: 'इन ' },
      token,
      { ...token, idx: 2, surface: ' ने कहा।' },
    ],
    lemmaId: null,
    headword: token.surface,
    onClose: vi.fn(),
    onSaved: saved,
  };
  const editor = render(ReaderDictionaryEditor, props);
  const form = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Dictionary form' });
  expect(form.value).toBe('खोजियों');
  expect(screen.queryByText('Dictionary lookup')).toBeNull();
  await fireEvent.input(form, { target: { value: 'खोजी' } });
  const prompt = new URL(
    screen.getByRole<HTMLAnchorElement>('link', { name: 'Ask ChatGPT ↗' }).href,
  );
  expect(prompt.searchParams.get('q')).toContain('【खोजियों】');
  expect(prompt.searchParams.get('q')).toContain('इन खोजियों ने कहा।');
  await fireEvent.click(await screen.findByRole('button', { name: 'खोजी NOUN 1. seeker' }));
  await waitFor(() =>
    expect(screen.getByLabelText<HTMLTextAreaElement>('English meaning').value).toBe('seeker\ninvestigator'),
  );
  await fireEvent.input(screen.getByLabelText('English meaning'), {
    target: { value: 'seeker, searcher\ninvestigator' },
  });
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Masculine ई' }).checked).toBe(true);
  const other = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Other forms' });
  expect(other.value).toBe('खोजियों');
  const typed = 'खोजियों, खोजी लोग, खोजी लोग,  ,\nखोजिए';
  other.focus();
  await fireEvent.input(other, { target: { value: typed } });
  expect(other.value).toBe(typed);
  expect(await screen.findByRole('button', { name: 'खोजी लोग' })).toBeTruthy();
  await fireEvent.keyDown(other, { key: 's', ctrlKey: true });
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({
      id: 'existing',
      version: 'v1',
      other: ['खोजियों', 'खोजी लोग', 'खोजिए'],
      meaning: 'seeker, searcher; investigator',
      excerpts: existing.draft.excerpts,
    }),
  }, undefined, 'hi');
  editor.unmount();
  render(ReaderDictionaryEditor, { ...props, lemmaId: existing.draft.id });
  expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Other forms' })).value)
    .toBe('खोजियों, खोजी लोग, खोजिए');
});
