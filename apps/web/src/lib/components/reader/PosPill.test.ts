import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/svelte';

import PosPill from './PosPill.svelte';

afterEach(() => {
  cleanup();
});

describe('PosPill', () => {
  it.each([
    ['perfective', 'perf'],
    ['imperfective', 'imp'],
  ] as const)('abbreviates %s and keeps the full tooltip', (aspect, abbr) => {
    const { container } = render(PosPill, { pos: 'VERB', grammar: { aspect } });
    expect(container.querySelector('.pos-abbr')?.textContent).toBe('v ' + abbr);
    expect(container.querySelector('[role="tooltip"]')?.textContent).toBe('verb, ' + aspect);
  });

  it('keeps motion compact and explains the full grammar on focus', () => {
    const { container } = render(PosPill, {
      pos: 'VERB', grammar: { aspect: 'imperfective', motion: 'multidirectional' },
    });
    expect(container.querySelector('.pos-abbr')?.textContent).toBe('v imp multi');
    expect(container.querySelector('.pos-pill')?.getAttribute('aria-label'))
      .toBe('verb, imperfective, multidirectional motion');
  });

  it('renders the abbreviated form for a known UD tag', () => {
    const { container } = render(PosPill, { pos: 'NOUN' });
    const pill = container.querySelector('[data-testid="pos-pill"]');
    expect(pill).not.toBeNull();
    expect(pill!.querySelector('.pos-abbr')?.textContent).toBe('n');
  });

  it('renders the full name inside the tooltip popover', () => {
    const { container } = render(PosPill, { pos: 'PROPN' });
    const pop = container.querySelector('[role="tooltip"]');
    expect(pop?.textContent?.trim()).toBe('proper noun');
  });

  it('exposes the full name via aria-label so screen readers read it instead of the abbr', () => {
    const { container } = render(PosPill, { pos: 'ADV' });
    const pill = container.querySelector<HTMLElement>(
      '[data-testid="pos-pill"]',
    );
    expect(pill?.getAttribute('aria-label')).toBe('adverb');
  });

  it('falls back to a lowercased copy for unknown tags', () => {
    const { container } = render(PosPill, { pos: 'WEIRD' });
    const pill = container.querySelector('[data-testid="pos-pill"]');
    expect(pill!.querySelector('.pos-abbr')?.textContent).toBe('weird');
    expect(pill!.querySelector('[role="tooltip"]')?.textContent?.trim()).toBe('weird');
  });

  it('forwards the optional class hook so callers can position the pill', () => {
    const { container } = render(PosPill, { pos: 'NOUN', class: 'extra-hook' });
    const pill = container.querySelector('[data-testid="pos-pill"]');
    expect(pill?.classList.contains('extra-hook')).toBe(true);
    expect(pill?.classList.contains('pos-pill')).toBe(true);
  });
});
