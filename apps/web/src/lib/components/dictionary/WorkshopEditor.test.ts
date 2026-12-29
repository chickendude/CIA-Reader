import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { emptyDraft } from '$lib/dictionary/workshop';
import { dictionaryProfile } from '$lib/dictionary/profiles';
import { workshop, WorkshopValidationError } from '$lib/dictionary/workshop-client';
import WorkshopEditor from './WorkshopEditor.svelte';

const { pushToast } = vi.hoisted(() => ({ pushToast: vi.fn() }));
vi.mock('$lib/components/toast/toast-store.js', () => ({ getToastStore: () => ({ pushToast }) }));
vi.mock(import('$lib/dictionary/workshop-client'), async original => ({ ...await original(), workshop: vi.fn() }));
afterEach(cleanup);

it('shows a failed save in a toast and keeps validation in the editor', async () => {
  const draft = emptyDraft('घर');
  let error = new Error('Dictionary request failed');
  vi.mocked(workshop).mockImplementation(async action => {
    if (action === 'save') throw error;
    return action === 'patterns' ? [] : { forms: {} };
  });
  render(WorkshopEditor, {
    language: 'hi', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  const save = screen.getByRole('button', { name: 'Save' });
  await fireEvent.click(save);
  expect(pushToast).toHaveBeenCalledWith({ kind: 'error', message: error.message });
  expect(screen.queryByText(error.message)).toBeNull();
  error = new WorkshopValidationError('Enter a meaning.');
  await fireEvent.click(save);
  expect(await screen.findByText(error.message)).toBeTruthy();
  expect(pushToast).toHaveBeenCalledTimes(1);
});

it('saves the possessive pronoun option on a Hindi phrase beginning with के', async () => {
  const draft = emptyDraft('के बारे में', 'ADP');
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms: {}, draft });
  render(WorkshopEditor, {
    language: 'hi', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  const option = screen.getByRole('checkbox', { name: 'Also match after possessive pronouns' });
  await fireEvent.click(option);
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ afterPossessivePronoun: true }),
  }, undefined, 'hi');
});

it('leaves Enter available for another meaning and saves both meanings with Ctrl+S', async () => {
  const draft = { ...emptyDraft('साथ छोड़ना', 'VERB'), meaning: 'to leave' };
  const word = { draft, external: '', uses: [], group: [], evidence: [] };
  const saved = vi.fn();
  vi.mocked(workshop).mockImplementation(async (action) => action === 'patterns' ? [] : word);
  render(WorkshopEditor, {
    language: 'hi', word, draft, working: false, observed: '',
    onsaved: saved, onopen: vi.fn(),
  });

  const meaning = screen.getByRole('textbox', { name: 'English meaning' });
  meaning.focus();
  expect(await fireEvent.keyDown(meaning, { key: 'Enter' })).toBe(true);
  await fireEvent.input(meaning, { target: { value: 'to leave\nto abandon' } });
  expect(saved).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(meaning);

  expect(await fireEvent.keyDown(meaning, { key: 's', ctrlKey: true })).toBe(false);
  expect(saved).toHaveBeenCalledTimes(1);
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ meaning: 'to leave; to abandon' }),
  }, undefined, 'hi');
});

it('keeps a hidden headword editable and saves the spelling without its marker', async () => {
  const draft = { ...emptyDraft('अलग-अलग', 'ADJ'), alternatives: ['अलग अलग', 'अलगअलग'], hiddenAlternatives: ['अलग अलग'] };
  vi.mocked(workshop).mockImplementation(async (action) =>
    action === 'patterns' ? [] : { forms: {}, draft });
  render(WorkshopEditor, {
    language: 'hi', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, working: false, observed: '', onsaved: vi.fn(), onopen: vi.fn(),
  });
  const input = screen.getByRole('textbox', { name: 'Alternative headwords' }) as HTMLInputElement;
  expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Dictionary form' }).value).toBe('अलग-अलग');
  expect(input.value).toBe('.अलग अलग, अलगअलग');
  await fireEvent.input(input, { target: { value: 'अलग अलग, .alag ' } });
  expect(input.value).toBe('अलग अलग, .alag ');
  await fireEvent.input(input, { target: { value: 'अलग अलग, .alag alag' } });
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', { draft: expect.objectContaining({
    alternatives: ['अलग अलग', 'alag alag'], hiddenAlternatives: ['alag alag'],
  }) }, undefined, 'hi');
});

it('shows the pattern word list without a separate inflected forms section', async () => {
  vi.mocked(workshop).mockImplementation(async (action) => action === 'patterns' ? [] : { forms: { घर: ['citation'], घरों: ['plural-oblique'] } });
  const draft = emptyDraft('घर');
  render(WorkshopEditor, {
    language: 'hi',
    word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft,
    working: false,
    observed: '',
    onsaved: vi.fn(),
    onopen: vi.fn(),
    ondeleted: vi.fn(),
  });

  expect(await screen.findByRole('button', { name: 'घरों' })).toBeTruthy();
  expect(screen.queryByText('Inflected forms')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Other forms' })).toBeTruthy();
});

it('offers a compatible Russian noun pattern and clears it if the grammar changes', async () => {
  const draft = { ...emptyDraft('юту́б-кана́л'), gender: 'masculine', animacy: 'inanimate' } as const;
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms: {}, draft });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  const pattern = screen.getByRole('radio', { name: /канал, каналы/ }) as HTMLInputElement;
  expect(pattern.checked).toBe(false);
  await fireEvent.click(pattern);
  expect(pattern.checked).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: 'feminine' }));
  expect(screen.queryByRole('radio', { name: /канал, каналы/ })).toBeNull();
  expect((screen.getByRole('radio', { name: 'No generated forms' }) as HTMLInputElement).checked).toBe(true);
});

it('lets a new proper noun use singular examples and opt back into plurals', async () => {
  const draft = emptyDraft('Лувр', 'PROPN');
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms: {}, draft });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  expect(screen.getByRole('group', { name: 'Inflection pattern' })).toBeTruthy();
  const singular = screen.getByRole('checkbox', { name: 'Singular only', checked: true });
  await fireEvent.click(screen.getByRole('radio', { name: /канал, канала/ }));
  await fireEvent.click(singular);
  expect(screen.getByRole('checkbox', { name: 'Singular only', checked: false })).toBe(singular);
  expect(screen.getByRole('radio', { name: /канал, каналы/, checked: true })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ paradigm: 'ru-noun-m-inanimate-y', singularOnly: false }),
  }, undefined, 'ru');
});

it('offers a surname for m/f proper nouns and shows both genders and the family plural', async () => {
  const draft = { ...emptyDraft('Курпа́тов', 'PROPN'), gender: 'common', animacy: 'animate' } as const;
  const inventory = dictionaryProfile('ru').inventory(draft.lemma, draft.pos, 'ru-surname-ov', draft);
  const forms = Object.fromEntries(inventory.slots.flatMap(s => s.forms).map(form => [form, ['ru-surname-ov']]));
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms, inventory });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: 'Курпатов', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  await fireEvent.click(screen.getByRole('radio', { name: /Surname/ }));
  expect(screen.getByRole('checkbox', { name: 'Singular only', checked: false })).toBeTruthy();
  const table = within(await screen.findByRole('table', { name: 'Declension' }));
  expect(table.getAllByRole('columnheader').map(th => th.textContent)).toEqual(['Case', 'Masculine', 'Feminine', 'Plural']);
  const row = table.getByRole('row', { name: /Instrumental/ });
  expect(within(row).getAllByRole('cell').map(td => td.textContent?.trim()))
    .toEqual(['Курпа́товым', 'Курпа́товой', 'Курпа́товыми']);
  await fireEvent.click(screen.getByRole('button', { name: 'masculine' }));
  expect(screen.getByRole('radio', { name: /Surname/, checked: true })).toBeTruthy();
});

it('lets a curator choose and save a possessive declension for an -ий adjective', async () => {
  const draft = emptyDraft('во́лчий', 'ADJ');
  const inventory = dictionaryProfile('ru').inventory(draft.lemma, draft.pos, 'ru-adj-possessive');
  const forms = Object.fromEntries(inventory.slots.flatMap(s => s.forms).map(form => [form, [inventory.paradigm]]));
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms, inventory, draft });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: 'волчья', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  expect(screen.getByRole('radio', { name: 'No generated forms', checked: true })).toBeTruthy();
  await fireEvent.click(screen.getByRole('radio', { name: /Possessive -ий/ }));
  const table = within(await screen.findByRole('table', { name: 'Declension' }));
  expect(table.getByRole('row', { name: /Nominative.*во́лчья.*во́лчье.*во́лчьи/ })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ paradigm: 'ru-adj-possessive' }),
  }, undefined, 'ru');
});

it('shows adjective agreement and a single comparative row for an unstressed observation', async () => {
  const draft = { ...emptyDraft('поня́тный', 'ADJ'), other: ['понятнее', 'попоня́тнее'] };
  const inventory = dictionaryProfile('ru').inventory(draft.lemma, draft.pos, 'ru-adj-qualitative');
  const forms = Object.fromEntries(inventory.slots.flatMap(s => s.forms).map(form => [form, [inventory.paradigm]]));
  for (const form of draft.other) forms[form] = ['explicit-form'];
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms, inventory });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: 'понятнее', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  await fireEvent.click(screen.getByRole('radio', { name: /поня́тнее/ }));
  const table = within(await screen.findByRole('table', { name: 'Declension' }));
  const columns = ['Masculine', 'Feminine', 'Neuter', 'Plural'];
  expect(table.getAllByRole('columnheader').map(th => th.textContent))
    .toEqual(['Case', ...columns, 'Superlative', ...columns]);
  const short = table.getByRole('row', { name: /Short/ });
  expect(within(short).getAllByRole('cell').map(td => td.textContent?.trim()))
    .toEqual(['поня́тен', 'поня́тна', 'поня́тно', 'поня́тны']);
  const comparative = table.getByRole('row', { name: /Comparative/ });
  expect(within(comparative).getByRole('cell').getAttribute('colspan')).toBe('4');
  expect(within(comparative).getAllByRole('button').map(b => b.textContent?.trim()))
    .toEqual(['поня́тнее', 'поня́тней']);
  expect(screen.queryByTitle('Exclude понятнее')).toBeNull();
  expect(screen.getAllByTitle('Exclude поня́тнее')).toHaveLength(1);
  expect(screen.getByTitle('Exclude попоня́тнее')).toBeTruthy();
  expect(table.getByRole('row', { name: /Dative.*поня́тнейшему/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Include form' })).toBeNull();
});

it('shows labeled Russian verb forms and keeps excluded forms restorable', async () => {
  const draft = {
    ...emptyDraft('читать', 'VERB'), paradigm: 'ru-verb-first', aspect: 'imperfective' as const,
    excluded: ['читай'],
  };
  const inventory = dictionaryProfile('ru').inventory(draft.lemma, draft.pos, draft.paradigm, draft);
  const forms = Object.fromEntries(inventory.slots.flatMap(s => s.forms)
    .filter(form => !draft.excluded.includes(form)).map(form => [form, [draft.paradigm]]));
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms, inventory });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  expect(screen.queryByRole('checkbox', { name: 'Singular only' })).toBeNull();
  expect(screen.getByRole('radio', { name: /First conjugation/, checked: true })).toBeTruthy();
  const table = await screen.findByRole('table', { name: 'Conjugation' });
  expect(table.querySelectorAll('tbody tr')).toHaveLength(13);
  expect(screen.getByRole('row', { name: /Present \(ты\).*читаешь/ })).toBeTruthy();
  expect(screen.getByRole('row', { name: /Past feminine.*читала/ })).toBeTruthy();
  expect(screen.queryByTitle('Exclude читай')).toBeNull();
  expect(screen.getByTitle('Restore читай')).toBeTruthy();
});

it('previews both numbers for all six cases, keeping excluded forms restorable', async () => {
  const draft = {
    ...emptyDraft('земля́'), gender: 'feminine' as const, animacy: 'inanimate' as const,
    paradigm: 'ru-noun-f-lya', excluded: ['земе́ль'],
  };
  const profile = dictionaryProfile('ru');
  const inventory = profile.inventory(draft.lemma, draft.pos, draft.paradigm, draft);
  const forms = Object.fromEntries(inventory.slots.flatMap(slot => slot.forms)
    .filter(form => !draft.excluded.includes(form)).map(form => [form, ['pattern']]));
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms, inventory });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  const table = await screen.findByRole('table', { name: 'Declension' });
  expect(table.querySelectorAll('td')).toHaveLength(12);
  expect(table.querySelectorAll('tbody tr')[1]?.textContent).toContain('земли́');
  expect(table.textContent).not.toContain('земе́ль');
  expect(screen.getByTitle('Restore земе́ль')).toBeTruthy();
});

it('lets each noun property have one selected button or none', async () => {
  const draft = { ...emptyDraft('кот'), gender: 'masculine', animacy: 'animate' } as const;
  vi.mocked(workshop).mockClear().mockImplementation(async action => action === 'patterns' ? [] : { forms: {}, draft });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  const gender = within(screen.getByRole('group', { name: 'Gender' }));
  const animacy = within(screen.getByRole('group', { name: 'Animacy' }));
  expect(gender.getAllByRole('button').map(button => button.textContent)).toEqual(['m', 'f', 'n', 'm/f']);
  expect(gender.getByRole('button', { pressed: true, name: 'masculine' })).toBeTruthy();
  expect(animacy.getByRole('button', { pressed: true }).textContent).toBe('animate');

  const feminine = gender.getByRole('button', { name: 'feminine' });
  const inanimate = animacy.getByRole('button', { name: 'inanimate' });
  await fireEvent.click(feminine);
  await fireEvent.click(inanimate);
  expect(gender.getByRole('button', { pressed: true })).toBe(feminine);
  expect(animacy.getByRole('button', { pressed: true })).toBe(inanimate);

  await fireEvent.click(feminine);
  expect(gender.queryByRole('button', { pressed: true })).toBeNull();
  expect(animacy.getByRole('button', { pressed: true })).toBe(inanimate);
  await fireEvent.click(inanimate);
  expect(animacy.queryByRole('button', { pressed: true })).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ gender: null, animacy: null }),
  }, undefined, 'ru');
});

it('edits Russian noun and verb properties independently', async () => {
  const draft = emptyDraft('сирота́');
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms: {}, draft });
  render(WorkshopEditor, {
    language: 'ru', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  const select = (name: string, value: string) =>
    fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
  await fireEvent.click(screen.getByRole('button', { name: 'common' }));
  await fireEvent.click(screen.getByRole('button', { name: 'animate' }));
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ gender: 'common', animacy: 'animate' }),
  }, undefined, 'ru');

  await select('Part of speech', 'VERB');
  expect(screen.queryByRole('group', { name: 'Gender' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Animacy' })).toBeNull();
  await select('Aspect', 'biaspectual');
  await select('Verb of motion', 'unidirectional');
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({ gender: null, animacy: null, aspect: 'biaspectual', motion: 'unidirectional' }),
  }, undefined, 'ru');
});

it('keeps Hindi gender optional with only masculine and feminine available', () => {
  const draft = emptyDraft('घर', 'PROPN');
  vi.mocked(workshop).mockImplementation(async action => action === 'patterns' ? [] : { forms: {}, draft });
  render(WorkshopEditor, {
    language: 'hi', word: { draft, external: '', uses: [], group: [], evidence: [] },
    draft, observed: '', working: false, onsaved: vi.fn(), onopen: vi.fn(),
  });
  const gender = within(screen.getByRole('group', { name: 'Gender' }));
  expect(gender.getAllByRole('button').map(button => button.textContent)).toEqual(['m', 'f']);
  expect(gender.queryByRole('button', { pressed: true })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Animacy' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: 'Verb of motion' })).toBeNull();
});

it('keeps a reviewed counterpart in the draft with its usage note until save', async () => {
  const draft = emptyDraft('прочита́ть', 'VERB');
  const review = { spelling: 'читать', type: 'aspect' as const };
  const target = { id: 'target', lemma: 'чита́ть', pos: 'VERB', aspect: 'imperfective', meaning: 'to read' };
  const word = { draft, external: '', uses: [], group: [], evidence: [], reviews: [review] };
  vi.mocked(workshop).mockClear().mockImplementation(async action => {
    if (action === 'search') return [target, { ...target, id: 'noun', pos: 'NOUN' }];
    return action === 'patterns' ? [] : { forms: {}, draft };
  });
  render(WorkshopEditor, {
    language: 'ru', word, draft, working: false, observed: '',
    onsaved: vi.fn(), onopen: vi.fn(),
  });
  await fireEvent.click(screen.getByRole('button', { name: 'Review читать' }));
  const choice = await screen.findByRole('button', { name: /чита́ть verb imperfective to read/ });
  expect(screen.queryByRole('button', { name: /чита́ть noun/ })).toBeNull();
  await fireEvent.click(choice);
  const note = screen.getByRole('textbox', { name: 'Usage note for чита́ть' });
  expect(note.closest('details')?.open).toBe(true);
  await fireEvent.input(note, { target: { value: 'Reading a book' } });
  expect(vi.mocked(workshop).mock.calls.some(([action]) => action === 'save')).toBe(false);
  await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(workshop).toHaveBeenCalledWith('save', {
    draft: expect.objectContaining({
      relations: [expect.objectContaining({ type: 'aspect', targetId: 'target', note: 'Reading a book' })],
      reviewed: [review],
    }),
  }, undefined, 'ru');
});

it('requests a background merge and blocks repeat edits to the source while it runs', async () => {
  const draft = { ...emptyDraft('вот', 'PART'), id: 'source' };
  const target = { id: 'target', lemma: 'вот', pos: 'INTJ', meaning: 'here' };
  const onmerge = vi.fn(), onsaved = vi.fn();
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.mocked(workshop).mockClear().mockImplementation(async action =>
    action === 'search' ? [target] : action === 'patterns' ? [] : { forms: {} });
  try {
    const props = {
      language: 'ru' as const, word: { draft, external: '', uses: [], group: [], evidence: [] },
      draft, observed: '', working: false, onsaved, onmerge, onopen: vi.fn(),
    };
    const { rerender } = render(WorkshopEditor, props);
    await fireEvent.click(screen.getByRole('button', { name: 'Merge into…' }));
    await fireEvent.click(await screen.findByRole('button', { name: /вот INTJ/ }));
    expect(onmerge).toHaveBeenCalledWith(target);
    await rerender({ ...props, merging: true });
    expect(screen.getByRole('status').textContent).toContain('Merging');
    await fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    expect(onsaved).not.toHaveBeenCalled();
    expect(vi.mocked(workshop).mock.calls.some(([action]) => action === 'save')).toBe(false);
  } finally {
    confirmation.mockRestore();
  }
});
