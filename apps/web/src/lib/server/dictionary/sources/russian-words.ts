import type { ImportEntry } from '../types.js';

export function russianWord(text: string) {
  if (typeof text !== 'string') return null;
  const word = text.normalize('NFC').trim();
  if (!word || word.length > 120 || /ъ(?:$|[ -])/iu.test(word)) return null;
  // A stress mark is valid only immediately after a vowel. Reject footnotes,
  // unresolved template syntax, old Cyrillic letters and Latin transliterations.
  return /^(?:[аеёиоуыэюя]́?|[бвгджзйклмнпрстфхцчшщъь])+(?:[ -](?:[аеёиоуыэюя]́?|[бвгджзйклмнпрстфхцчшщъь])+)*$/iu.test(
    word,
  )
    ? word
    : null;
}

export interface RussianEntry extends ImportEntry {
  evidence: Record<string, unknown>;
  forms: { surface: string }[];
}
