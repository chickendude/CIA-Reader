import { and, eq } from 'drizzle-orm';
import { SUPPORTED_LANGUAGE_CODES, type LanguageCode } from '@ciareader/shared-types';
import { db, schema } from './db/index.js';
import { addableLanguageOptions, visibleLanguageCodes } from './language-context.js';

const languages = schema.userLanguages;
const switcherFields = {
  language: languages.language,
  hiddenInSwitcher: languages.hiddenInSwitcher,
};

export async function listLanguageOptions(userId: string) {
  const rows = await db.select(switcherFields).from(languages).where(eq(languages.userId, userId));
  const visible = visibleLanguageCodes(rows);
  const hidden = new Set(rows.filter((row) => row.hiddenInSwitcher).map((row) => row.language));
  return {
    // Keep the default stable when the reader has no language cookie and toggles an eye.
    owned: SUPPORTED_LANGUAGE_CODES.filter((code) => rows.some((row) => row.language === code)),
    visible,
    addable: addableLanguageOptions(visible).map((lang) => ({
      ...lang,
      hidden: hidden.has(lang.code),
    })),
  };
}

export async function setUserLanguageVisibility(
  userId: string,
  code: LanguageCode,
  visibility: 'hide' | 'show',
) {
  return db.transaction(async (tx) => {
    // Lock the whole list so two tabs cannot hide the last two languages at once.
    const rows = await tx.select(switcherFields).from(languages)
      .where(eq(languages.userId, userId)).orderBy(languages.language).for('update');
    if (!rows.some((row) => row.language === code)) {
      return { ok: false, message: 'Add this language first.' } as const;
    }
    if (visibility === 'hide' && !visibleLanguageCodes(rows).some((option) => option !== code)) {
      return { ok: false, message: 'Keep at least one language visible.' } as const;
    }

    await tx.update(languages)
      .set({ hiddenInSwitcher: visibility === 'hide', updatedAt: new Date() })
      .where(and(eq(languages.userId, userId), eq(languages.language, code)));
    return { ok: true } as const;
  });
}

export async function addUserLanguage(
  userId: string,
  code: LanguageCode,
): Promise<void> {
  await db
    .insert(schema.userLanguages)
    .values({ userId, language: code })
    // Selecting an existing language keeps its visibility and preferences.
    .onConflictDoNothing();
}
