import { listLanguageOptions } from '$lib/server/user-languages.js';
import {
  LANG_COOKIE,
  type LanguageOption,
  languageOption,
  resolveCurrentLanguage,
} from '$lib/server/language-context.js';
import { SUPPORTED_LANGUAGE_CODES } from '@ciareader/shared-types';
import type { LayoutServerLoad } from './$types';

function byEnglishName(a: LanguageOption, b: LanguageOption) {
  return a.displayName.localeCompare(b.displayName, 'en');
}

export const load: LayoutServerLoad = async ({ locals, cookies }) => {
  let options: Awaited<ReturnType<typeof listLanguageOptions>> = { owned: [], visible: [], addable: [] };
  if (locals.user?.id) {
    try {
      options = await listLanguageOptions(locals.user.id);
    } catch (err) {
      // Don't take the layout offline over a bad query — the picker
      // just renders empty in that case.
      console.error('layout: user_languages query failed:', err);
    }
  }

  const currentLanguage = resolveCurrentLanguage(
    cookies.get(LANG_COOKIE),
    options.owned,
  );

  return {
    user: locals.user
      ? {
          id: locals.user.id,
          email: locals.user.email,
          displayName: locals.user.displayName,
          role: locals.user.role,
          // layout drives the VerifyEmailBanner. Boolean
          // (rather than the timestamp) to keep the page-data
          // surface small and serializable-friendly.
          emailVerified: locals.user.emailVerifiedAt !== null,
        }
      : null,
    currentLanguage,
    addableLanguages: options.addable.sort(byEnglishName),
    availableLanguages: (locals.user ? options.visible : SUPPORTED_LANGUAGE_CODES)
      .map(languageOption).sort(byEnglishName),
  };
};
