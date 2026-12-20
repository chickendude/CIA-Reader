// Actions and services also enforce permissions because actions run before layout loads.
import { canModerate } from '$lib/roles';
import { error, redirect } from '@sveltejs/kit';
import { listGrantedLanguages } from '$lib/server/dictionary/permissions.js';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
  if (!locals.user) {
    throw redirect(303, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  const role = locals.user.role;
  if (!canModerate(role)) {
    throw error(403, 'Moderator access required');
  }
  const grantedLanguages = await listGrantedLanguages({
    id: locals.user.id,
    role,
  });
  return {
    moderator: {
      id: locals.user.id,
      role,
      grantedLanguages,
    },
  };
};
