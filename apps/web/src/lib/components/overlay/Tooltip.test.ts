import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import Tooltip from './Tooltip.svelte';

afterEach(cleanup);

const children = createRawSnippet(() => ({ render: () => '<span>n</span>' }));

it('positions the label outside a scrollable boundary and dismisses it on scroll', async () => {
  const view = render(Tooltip, { label: 'noun', children });
  const trigger = view.getByRole('button', { name: 'noun' });
  view.container.setAttribute('data-tooltip-boundary', '');
  vi.spyOn(view.container, 'getBoundingClientRect').mockReturnValue(new DOMRect(30, 100, 220, 80));
  vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(70, 120, 20, 16));

  await fireEvent.click(trigger);
  const tip = view.getByRole('tooltip');
  expect(trigger.getAttribute('aria-describedby')).toBe(tip.id);
  expect(tip.style.top).toBe('92px');
  expect(tip.style.left).toBe('80px');
  await fireEvent.scroll(view.container);
  expect(view.queryByRole('tooltip')).toBeNull();
  expect(trigger.hasAttribute('aria-describedby')).toBe(false);
});

it('consumes Escape only while open so the next press can dismiss a parent overlay', async () => {
  const view = render(Tooltip, { label: 'noun', children });
  const trigger = view.getByRole('button');
  const keydown = vi.fn();
  view.container.addEventListener('keydown', keydown);
  await fireEvent.click(trigger);
  await fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(view.queryByRole('tooltip')).toBeNull();
  expect(keydown).not.toHaveBeenCalled();
  await fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(keydown).toHaveBeenCalledOnce();
});
