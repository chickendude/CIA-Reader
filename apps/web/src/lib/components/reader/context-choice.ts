import type { ServerToken } from './types.js';

// The server determines the language and permissions from the token's chapter.
export async function confirmContext(token: ServerToken, selectedLemmaIds: string[], sourceEnd?: number) {
  const response = await fetch(`/api/v1/tokens/${token.id}/context`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ selectedLemmaIds, expectedVersion: token.contextVersion, sourceEnd }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? 'Could not save this selection.');
  window.dispatchEvent(new CustomEvent('context-choice-changed', { detail: result.token }));
}
