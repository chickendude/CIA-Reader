export type DeckPreferences = {
  scope: 'target' | 'unknown';
  target: number;
  minOccurrences: number;
  includeStudied: boolean;
  ignoreProper: boolean;
  ignoreLoans: boolean;
  sourceId: string;
  knownCoverage: number;
};

export function deckPreferenceKey(userId: string | undefined, language: string) {
  return `parhiba.anki.export.${userId ?? 'guest'}.${language}`;
}

export function validPercent(value: unknown, min: number): value is number {
  return typeof value === 'number' && value >= min && value <= 100 && Number.isInteger(value * 10);
}

export function validMinimum(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

export function readDeckPreferences(raw: string | null | undefined, language: string): DeckPreferences | null {
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return null;
    return {
      scope: saved.scope === 'unknown' ? 'unknown' : 'target',
      target: validPercent(saved.target, 0.1) ? saved.target : 98,
      minOccurrences: validMinimum(saved.minOccurrences) ? saved.minOccurrences : 1,
      includeStudied: saved.includeStudied === true,
      ignoreProper: saved.ignoreProper === true,
      ignoreLoans: language === 'hi' && saved.ignoreLoans === true,
      sourceId: typeof saved.sourceId === 'string' && saved.sourceId.length <= 36 ? saved.sourceId : '',
      knownCoverage: validPercent(saved.knownCoverage, 0) ? saved.knownCoverage : 98,
    };
  } catch {
    return null;
  }
}
