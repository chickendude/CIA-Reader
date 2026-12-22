import type { LanguageCode } from '@ciareader/shared-types';
import { workshopPath } from './profiles';

export class WorkshopValidationError extends Error {}

export async function workshop<T>(
  action: string,
  fields: Record<string, unknown>,
  signal: AbortSignal | undefined,
  language: LanguageCode,
): Promise<T> {
  const r = await fetch(workshopPath(language) + '/workshop/actions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, ...fields }),
    signal,
  });
  if (!r.ok) {
    const body = await r.json().catch(() => null);
    const message = typeof body?.message === 'string' ? body.message.trim() : '';
    if (message && (r.status === 400 || r.status === 422)) throw new WorkshopValidationError(message);
    throw new Error(message || 'Dictionary request failed');
  }
  return r.json();
}
