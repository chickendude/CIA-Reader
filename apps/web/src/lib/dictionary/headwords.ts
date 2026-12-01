export function formatHeadwords(headword: string, alternatives: string[] = []) {
  return [headword, ...alternatives].join(' / ');
}
