import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it } from 'vitest';
import UniqueWords from './UniqueWords.svelte';

afterEach(cleanup);

const bands = [
  { status: 'unknown', frequency: 2, matches: 2, entries: 2080, proper: false, loan: false },
  { status: 'known', frequency: .5, matches: 1, entries: 1323, proper: true, loan: false },
  { status: 'unresolved', frequency: 489, matches: 489, entries: 1, proper: false, loan: false },
] as const;

it('shows all possible readings without adding unparsed occurrences, and updates with the selection', async () => {
  const view = render(UniqueWords, { resolved: 2080, bands: [...bands] });
  const trigger = screen.getByRole('button', { name: /ambiguous/ });
  expect(screen.getByText('2,080–3,403')).toBeTruthy();
  await fireEvent.click(trigger);
  expect(screen.getByRole('tooltip').textContent).toBe('There are some ambiguous forms');
  await fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(screen.queryByRole('tooltip')).toBeNull();
  await view.rerender({ resolved: 2080, bands: [bands[0], bands[2]] });
  expect(screen.getByText('2,080')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});
