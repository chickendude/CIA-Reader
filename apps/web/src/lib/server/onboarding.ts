import { eq } from 'drizzle-orm';
import { db, schema } from './db/index.js';
import type { User, UserLanguage } from './db/schema.js';
import type { LanguageCode } from '@ciareader/shared-types';

const ONBOARDING_PATH = '/onboarding';

/**
 * Sign-in, onboarding and API routes must remain reachable while a reader is setting up their
 * account.
 */
export function shouldRedirectToOnboarding(
  user: Pick<User, 'onboardedAt'> | null,
  pathname: string,
): boolean {
  if (!user) return false;
  if (user.onboardedAt !== null) return false;
  if (pathname === ONBOARDING_PATH || pathname.startsWith(`${ONBOARDING_PATH}/`)) return false;
  if (pathname.startsWith('/api/')) return false;
  if (pathname === '/login' || pathname.startsWith('/login/')) return false;
  if (pathname === '/logout' || pathname.startsWith('/logout/')) return false;
  if (pathname === '/register' || pathname.startsWith('/register/')) return false;
  return true;
}

export async function completeOnboarding(
  userId: string,
  languageCode: LanguageCode,
): Promise<{ user: User; language: UserLanguage }> {
  const now = new Date();
  const [lang] = await db
    .insert(schema.userLanguages)
    .values({
      userId,
      language: languageCode,
    })
    .onConflictDoUpdate({
      target: [schema.userLanguages.userId, schema.userLanguages.language],
      set: { hiddenInSwitcher: false, updatedAt: now },
    })
    .returning();
  if (!lang) throw new Error('onboarding upsert returned no row');

  const [user] = await db
    .update(schema.users)
    .set({ onboardedAt: now, updatedAt: now })
    .where(eq(schema.users.id, userId))
    .returning();
  if (!user) throw new Error('user not found');

  return { user, language: lang };
}
