import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, expect, it } from 'vitest';
import BookMetrics from './BookMetrics.svelte';

afterEach(cleanup);

const stats = {
  words: 20, uniqueWords: 5, unresolved: 0, unparsedWords: 0,
  knownWords: 12, learningWords: 4, knownHeadwords: 2, learningHeadwords: 1,
  knownPct: 60, learningPct: 80, uniquePct: 40,
};

it('shows word counts without personal coverage when signed out', () => {
  render(BookMetrics, { signedIn: false, stats, showUniqueCoverage: true });
  expect(screen.queryByText('Coverage')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Vocabulary coverage breakdown' })).toBeNull();
  expect(screen.queryByText('40% known')).toBeNull();
  expect(screen.getByText('20')).toBeTruthy();
  expect(screen.getByText('5')).toBeTruthy();
  expect(screen.getByText('Unparsed words')).toBeTruthy();
});

it('shows combined coverage with separate Known and Learning counts in the breakdown', async () => {
  render(BookMetrics, { signedIn: true, stats });
  expect(screen.getByText('80%')).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Vocabulary coverage breakdown' });
  const hover = Object.assign(new Event('pointerenter'), { pointerType: 'mouse' });
  await fireEvent(button.parentElement!, hover);
  const tooltip = screen.getByRole('tooltip');
  expect(tooltip.textContent).toContain('Known 60% (2 words)');
  expect(tooltip.textContent).toContain('Learning 20% (1 word)');
});
