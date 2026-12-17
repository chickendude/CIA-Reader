import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { goto, invalidateAll } from '$app/navigation';
import { createRawSnippet } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';

import AppShell from './AppShell.svelte';

const page = vi.hoisted(() => ({
  url: new URL('http://localhost/profile'),
  route: { id: '/profile' },
  params: {} as { language?: string },
}));
vi.mock('$app/state', () => ({ page }));
vi.mock('$app/navigation', () => ({ afterNavigate: vi.fn(), goto: vi.fn(), invalidateAll: vi.fn() }));
vi.mock('$app/forms', () => ({ enhance: vi.fn() }));
vi.mock('$lib/components/toast/toast-store.js', () => ({ getToastStore: () => ({ pushToast: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([
  ['/dictionary/[language]', '/dictionary/ru', 'ru', '/dictionary/hi'],
  ['/dictionary/[language]', '/dictionary/ru?id=old&q=слово&offset=30&textId=old&mode=public', 'hi', '/dictionary/hi?mode=public'],
  ['/stats/[language]', '/stats/ru?textLimit=5&textOffset=10&collectionOffset=5', 'ru', '/stats/hi?textLimit=5'],
  ['/words', '/words?status=known&offset=200', 'ru', '/words?status=known'],
  ['/library/all', '/library/all?offset=20&limit=10', 'ru', '/library/all?limit=10'],
  ['/profile', '/profile?keep=1', 'ru', null],
])('switches to Hindi from %s at %s', async (route, path, currentLanguage, target) => {
  page.url = new URL(path, 'http://localhost');
  page.route.id = route;
  page.params = route.includes('[language]') ? { language: 'ru' } : {};
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  render(AppShell, {
    user: null,
    currentLanguage,
    availableLanguages: [
      { code: 'ru', displayName: 'Russian', nativeName: 'Русский', glyph: 'Р' },
      { code: 'hi', displayName: 'Hindi', nativeName: 'हिन्दी', glyph: 'ह' },
    ],
    children: createRawSnippet(() => ({ render: () => '<main>Current screen</main>' })),
  });

  await fireEvent.click(screen.getByRole('button', { name: /Switch language/ }));
  await fireEvent.click(screen.getByRole('menuitemradio', { name: /Hindi/ }));
  if (target) {
    await waitFor(() => expect(goto).toHaveBeenCalledWith(
      new URL(target, page.url), expect.objectContaining({ invalidateAll: true, replaceState: true }),
    ));
    expect(invalidateAll).not.toHaveBeenCalled();
  } else {
    await waitFor(() => expect(invalidateAll).toHaveBeenCalledOnce());
    expect(goto).not.toHaveBeenCalled();
  }
});

it('keeps a hidden selection in the trigger and out of the language menu', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ languages: [] }) }));
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  render(AppShell, {
    user: { id: 'u1', email: 'reader@example.com', displayName: null, role: 'user' },
    currentLanguage: 'ru',
    availableLanguages: [{ code: 'hi', displayName: 'Hindi', nativeName: 'हिन्दी', glyph: 'ह' }],
    addableLanguages: [{ code: 'ru', displayName: 'Russian', nativeName: 'Русский', glyph: 'Р', hidden: true }],
    children: createRawSnippet(() => ({ render: () => '<main>Current screen</main>' })),
  });
  await fireEvent.click(screen.getByRole('button', { name: /currently Russian/ }));
  expect(screen.queryByRole('menuitemradio', { name: /Russian/ })).toBeNull();
  expect(screen.getByRole('menuitemradio', { name: /Hindi/ })).toBeTruthy();
});

it('opens Manage languages over the current screen and returns focus on Escape', async () => {
  const fetchCounts = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ languages: [
      { code: 'hi', knownLemmaCount: 1234 },
      { code: 'mr', knownLemmaCount: 1 },
    ] }),
  });
  vi.stubGlobal('fetch', fetchCounts);
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  render(AppShell, {
    user: { id: 'u1', email: 'reader@example.com', displayName: null, role: 'user' },
    currentLanguage: 'hi',
    availableLanguages: [{ code: 'hi', displayName: 'Hindi', nativeName: 'हिन्दी', glyph: 'ह' }],
    addableLanguages: [
      { code: 'mr', displayName: 'Marathi', nativeName: 'मराठी', glyph: 'म', hidden: true },
      { code: 'or', displayName: 'Odia', nativeName: 'ଓଡ଼ିଆ', glyph: 'ଓ', hidden: false },
    ],
    children: createRawSnippet(() => ({ render: () => '<main>Current screen</main>' })),
  });

  const trigger = screen.getByRole('button', { name: /Switch language/ });
  const content = screen.getByText('Current screen');
  expect(fetchCounts).not.toHaveBeenCalled();
  await fireEvent.click(trigger);
  expect(await screen.findByRole('menuitemradio', { name: /1,234/ })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Manage languages' }));
  const dialog = screen.getByRole('dialog', { name: 'Manage languages' });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.getByText('1,234')).toBeTruthy();
  const available = within(dialog).getByRole('list', { name: 'Add a language' });
  expect(within(dialog).queryByRole('combobox')).toBeNull();
  const entries = within(available).getAllByRole('listitem');
  expect(entries).toHaveLength(2);
  expect(within(entries[0]!).getByText('1')).toBeTruthy();
  expect(within(entries[0]!).getByRole('button', { name: 'Restore Marathi' }).getAttribute('value')).toBe('show');
  expect(within(entries[0]!).getByRole('button', { name: 'Switch to Marathi' }).hasAttribute('name')).toBe(false);
  expect(within(entries[1]!).getByRole('button', { name: 'Add Odia' }).hasAttribute('name')).toBe(false);
  expect(screen.getByRole('button', { name: 'Switch to Hindi', current: true })).toBeTruthy();
  expect(fetchCounts).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Current screen')).toBe(content);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Hide Hindi' }).disabled).toBe(true);

  await fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);

  fetchCounts.mockResolvedValue({ ok: true, json: async () => ({ languages: [{ code: 'hi', knownLemmaCount: 0 }] }) });
  await fireEvent.click(trigger);
  expect(await screen.findByText('0')).toBeTruthy();
  expect(fetchCounts).toHaveBeenCalledTimes(2);
});
