export const plain = (word: string) => word.replace(/\u0301/gu, '');
export const key = (word: string) => plain(word.normalize('NFC')).toLowerCase();
const vowel = /[аеёиоуыэюя]/iu;

// A reader attachment can repeat a generated form without its stress mark.
// Prefer the marked spelling for display, keeping distinct stress placements.
export function preferredRussianSpelling(forms: string[]) {
  const marked = new Map<string, string>();
  for (const form of forms) {
    if (form.includes('\u0301')) marked.set(key(form), form);
  }
  return (form: string) => form.includes('\u0301') ? form : marked.get(key(form)) ?? form;
}

// Move stress only when the headword supplies it. Never remove stress from
// the fixed part of a compound such as юту́б-кана́л.
export function stress(word: string, part: string, first = false) {
  const bare = plain(part);
  if (!word.includes('\u0301') || /ё/iu.test(bare)) return bare;
  return bare.replace(first ? vowel : /[аеёиоуыэюя](?=[^аеёиоуыэюя]*$)/iu, '$&\u0301');
}

export function suffix(word: string, stem: string, onEnding: boolean) {
  return (ending: string) => onEnding ? plain(stem) + stress(word, ending, true) : stem + ending;
}
