import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, expect, it, vi } from 'vitest';
import ReprocessSeries from './ReprocessSeries.svelte';

const { invalidateAll, pushToast } = vi.hoisted(() => ({ invalidateAll: vi.fn(), pushToast: vi.fn() }));
vi.mock('$app/navigation', () => ({ invalidateAll }));
vi.mock('$lib/components/toast/toast-store.js', () => ({ getToastStore: () => ({ pushToast }) }));

const options = {
  title: 'Practice', media: 'podcast' as const, count: 388,
  target: { series: 'Practice', language: 'ru', media: 'podcast', catalog: 'official' },
  progress: { total: 388, remaining: 0 },
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('confirms the full series from the library icon and sends only its identity', async () => {
  vi.stubGlobal('scrollTo', vi.fn());
  const request = vi.fn().mockResolvedValue(Response.json({ dispatched: 388 }, { status: 202 }));
  vi.stubGlobal('fetch', request);
  render(ReprocessSeries, { props: { ...options, icon: true } });
  const trigger = screen.getByRole('button', { name: 'Reprocess series Practice' });
  trigger.focus();
  await fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog');
  expect(dialog.textContent).toContain('all 388 episodes');
  expect(dialog.contains(document.activeElement)).toBe(true);
  await fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  await fireEvent.click(trigger);
  await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(request).not.toHaveBeenCalled();
  await fireEvent.click(trigger);
  await fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Reprocess' }));
  await waitFor(() => expect(invalidateAll).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledWith('/api/v1/series/reprocess', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(options.target),
  });
  expect(pushToast).toHaveBeenCalledWith(expect.objectContaining({ kind: 'success' }));
});

it('shows queue progress instead of allowing another request', () => {
  render(ReprocessSeries, { props: { ...options, progress: { total: 388, remaining: 300 } } });
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Reprocessing 88 of 388' });
  expect(button.disabled).toBe(true);
});
