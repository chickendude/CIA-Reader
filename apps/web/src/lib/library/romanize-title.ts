import { LANGUAGES, type LanguageCode } from '@ciareader/shared-types';

// One Cyrillic letter can expand to several Latin letters.
export const maxRomanizedTitle = 1000;

const russian: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y',
  ь: '', э: 'e', ю: 'yu', я: 'ya',
};

export function romanizeRussian(text: string) {
  return text.normalize().replace(/[а-яё]+/giu, word => {
    const capitals = word.length > 1 && word === word.toUpperCase();
    return Array.from(word, letter => {
      const lower = letter.toLowerCase();
      const latin = russian[lower] ?? letter;
      if (letter === lower) return latin;
      return capitals ? latin.toUpperCase() : latin.charAt(0).toUpperCase() + latin.slice(1);
    }).join('');
  });
}

// Only the language service's default romanizers need a network request.
export function localTitle(language: LanguageCode, title: string): string | undefined {
  switch (LANGUAGES[language].titleRomanization) {
    case 'identity': return title;
    case 'russian': return romanizeRussian(title);
    case 'default':
      return /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(title) ? undefined : title;
  }
}
