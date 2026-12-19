import { error, fail } from '@sveltejs/kit';
import { isSupportedLanguage } from '@ciareader/shared-types';
import { z } from 'zod';
import { userRoles } from '$lib/roles';
import { AccessChangedError, LastAdminError, setUserRole, UserNotFoundError } from '$lib/server/dictionary/admin.js';
import { ForbiddenError } from '$lib/server/dictionary/permissions.js';
import { blockNetwork, isNetworkBlocked, listBlockedNetworks, networkKey, unblockNetwork } from '$lib/server/auth/user-networks.js';
import {
  deleteReviewedUsers, directoryFilters, listIpGroups, listUsers, reviewDeletion, selectedSignupRetries,
} from '$lib/server/auth/user-directory.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ parent, url, setHeaders, getClientAddress }) => {
  const { moderator } = await parent();
  if (moderator.role !== 'admin') error(403, 'Admin role required');
  setHeaders({ 'cache-control': 'private, no-store' });
  const filters = directoryFilters(url);
  const [result, blockedNetworks, selectedBlocked, retrySummary] = await Promise.all([
    filters.grouped ? listIpGroups(filters) : listUsers(filters),
    filters.grouped ? listBlockedNetworks() : [],
    filters.network ? isNetworkBlocked(filters.network) : false,
    filters.network && !filters.grouped ? selectedSignupRetries(filters.network) : null,
  ]);
  const usingSelectedNetwork = !!filters.network && filters.network === networkKey(getClientAddress);
  return { filters, ...result, blockedNetworks, selectedBlocked, usingSelectedNetwork, retrySummary, asOf: Date.now() };
};

function adminId(locals: App.Locals) {
  if (locals.user?.role !== 'admin') error(403, 'Admin role required');
  return locals.user.id;
}

const idsSchema = z.array(z.string().uuid());
const networkSchema = z.string().regex(/^[0-9a-f]{64}$/);
const networksSchema = z.array(networkSchema);
const roleSchema = z.enum(userRoles);
const languagesSchema = z.array(z.string().refine(isSupportedLanguage)).transform(values => [...new Set(values)]);
const accessSchema = z.object({
  user: z.string().uuid(), role: roleSchema, previousRole: roleSchema,
  languages: languagesSchema, previousLanguages: languagesSchema,
});

export const actions = {
  access: async ({ locals, request }) => {
    const actor = adminId(locals);
    const fields = await request.formData();
    const input = accessSchema.safeParse({
      user: fields.get('user'), role: fields.get('role'), previousRole: fields.get('previousRole'),
      languages: fields.getAll('language'), previousLanguages: fields.getAll('previousLanguage'),
    });
    if (!input.success || (input.data.role !== 'curator' && input.data.languages.length))
      return fail(400, { message: 'Invalid role or dictionary languages.' });
    const { user, role, ...edit } = input.data;
    if (user === actor) return fail(403, { message: 'Admin accounts are read-only here.' });
    try {
      await setUserRole(user, role, { ...edit, adminId: actor });
    } catch (cause) {
      if (cause instanceof LastAdminError) return fail(409, { message: 'At least one admin must remain.' });
      if (cause instanceof UserNotFoundError) return fail(404, { message: 'This account no longer exists.' });
      if (cause instanceof AccessChangedError) return fail(409, { message: 'Permissions changed. Refresh the page and try again.' });
      if (cause instanceof ForbiddenError) return fail(403, { message: cause.message });
      throw cause;
    }
    return { notice: 'Permissions saved.' };
  },
  block: async ({ locals, request, getClientAddress }) => {
    adminId(locals);
    const network = networkSchema.safeParse((await request.formData()).get('network'));
    if (!network.success) return fail(400, { message: 'Invalid IP group.' });
    if (network.data === networkKey(getClientAddress)) {
      return fail(400, { message: 'You are using this IP address. Blocking it would lock you out.' });
    }
    await blockNetwork(network.data);
    return { notice: 'IP address blocked.' };
  },
  unblock: async ({ locals, request }) => {
    adminId(locals);
    const network = networkSchema.safeParse((await request.formData()).get('network'));
    if (!network.success) return fail(400, { message: 'Invalid IP group.' });
    await unblockNetwork(network.data);
    return { notice: 'IP address unblocked.' };
  },
  review: async ({ locals, request, url }) => {
    adminId(locals);
    const fields = await request.formData();
    const ids = idsSchema.safeParse(fields.getAll('user'));
    const networks = networksSchema.safeParse(fields.getAll('network'));
    if (!ids.success || !networks.success) return fail(400, { message: 'Invalid selection.' });
    if (!ids.data.length && !networks.data.length) return fail(400, { message: 'Select at least one user or IP group.' });
    const preview = await reviewDeletion(directoryFilters(url), ids.data, networks.data);
    if (!preview.length) return fail(400, { message: 'The selection contains no deletable users.' });
    return { preview };
  },
  delete: async ({ locals, request }) => {
    const actor = adminId(locals);
    const fields = await request.formData();
    const ids = idsSchema.nonempty().safeParse(fields.getAll('user'));
    if (!ids.success || fields.get('confirm') !== 'delete') {
      return fail(400, { message: 'Review and confirm the accounts to delete.' });
    }
    return { deleted: await deleteReviewedUsers(actor, [...new Set(ids.data)]) };
  },
} satisfies Actions;
