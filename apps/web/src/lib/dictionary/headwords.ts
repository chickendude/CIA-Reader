export function formatHeadwords(headword: string, alternatives: string[] = []) {
  return [headword, ...alternatives].join(' / ');
}

export type StoredHeadwords = {
  alternatives?: string[] | null;
  hiddenAlternatives?: string[] | null;
};

export function visibleAlternatives(headword: string, { alternatives, hiddenAlternatives }: StoredHeadwords) {
  const hidden = new Set(hiddenAlternatives);
  return [...new Set(alternatives)].filter((word) => word !== headword && !hidden.has(word));
}
