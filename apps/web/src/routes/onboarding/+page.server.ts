import { fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { completeOnboarding } from '$lib/server/onboarding.js';
import {
  LANGUAGES,
  SUPPORTED_LANGUAGE_CODES,
  type LanguageCode,
} from '@ciareader/shared-types';
import type { Actions, PageServerLoad } from './$types';

const onboardingSchema = z.object({
  language: z.enum(SUPPORTED_LANGUAGE_CODES as readonly [LanguageCode, ...LanguageCode[]]),
});

export const load: PageServerLoad = ({ locals, url }) => {
  if (!locals.user) throw redirect(303, `/login?next=${encodeURIComponent(url.pathname)}`);
  // A user who's already onboarded should not see the picker again — the
  // profile page exposes per-language edits.
  if (locals.user.onboardedAt !== null) throw redirect(303, '/');

  return {
    languages: SUPPORTED_LANGUAGE_CODES.map((code) => ({
      code,
      displayName: LANGUAGES[code].displayName,
      nativeName: LANGUAGES[code].nativeName,
      script: LANGUAGES[code].script,
    })),
  };
};

type OnboardingResult =
  | { ok: true }
  | { ok: false; message: string };

export const actions: Actions = {
  default: async ({ locals, request }) => {
    if (!locals.user) {
      return fail(401, { ok: false, message: 'Unauthorized' } satisfies OnboardingResult);
    }
    if (locals.user.onboardedAt !== null) {
      // A concurrent submit after the page raced a completion — just succeed.
      return { ok: true } satisfies OnboardingResult;
    }
    const form = Object.fromEntries(await request.formData());
    const parsed = onboardingSchema.safeParse(form);
    if (!parsed.success) {
      return fail(400, {
        ok: false,
        message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      } satisfies OnboardingResult);
    }
    await completeOnboarding(locals.user.id, parsed.data.language);
    throw redirect(303, '/');
  },
};
