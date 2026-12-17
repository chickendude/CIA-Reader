import type { ServerToken } from './types.js';

// The original Hindi endpoint also serves Russian books. The server identifies
// the language and checks permissions from the token's chapter.
export async function confirmContext(token: ServerToken, selectedLemmaIds: string[], sourceEnd?: number) {
  const response = await fetch(`/api/v1/tokens/${token.id}/hindi-context`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ selectedLemmaIds, expectedVersion: token.contextVersion, sourceEnd }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message ?? 'Could not save this selection.');
  window.dispatchEvent(new CustomEvent('hindi-context-choice-changed', { detail: result.token }));
}
