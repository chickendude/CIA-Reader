// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { deleteReviewedUsers, listUsers, reviewDeletion } from '$lib/server/auth/user-directory.js';
import { actions, load } from './+page.server.js';
import { blockNetwork, networkKey, unblockNetwork } from '$lib/server/auth/user-networks.js';
import { LastAdminError, setUserRole } from '$lib/server/dictionary/admin.js';

vi.mock('$lib/server/dictionary/admin.js', async importOriginal => ({
  ...await importOriginal<typeof import('$lib/server/dictionary/admin.js')>(),
  setUserRole: vi.fn(),
}));

vi.mock('$lib/server/auth/user-networks.js', async importOriginal => ({
  ...await importOriginal<typeof import('$lib/server/auth/user-networks.js')>(),
  blockNetwork: vi.fn(), unblockNetwork: vi.fn(),
}));

vi.mock('$lib/server/auth/user-directory.js', async importOriginal => ({
  ...await importOriginal<typeof import('$lib/server/auth/user-directory.js')>(),
  listUsers: vi.fn(), deleteReviewedUsers: vi.fn(), reviewDeletion: vi.fn(),
}));

function event(role: string, query = '') {
  return {
    parent: async () => ({ moderator: { role } }),
    url: new URL(`http://localhost/moderation/users${query}`),
    setHeaders: vi.fn(),
  } as unknown as Parameters<typeof load>[0];
}

it('blocks curators before querying account details', async () => {
  await expect(load(event('curator'))).rejects.toMatchObject({ status: 403 });
  expect(listUsers).not.toHaveBeenCalled();
});

it('passes the selected filters and page to the admin directory', async () => {
  const request = event('admin', '?joined=24h&verification=unverified&page=2');
  await load(request);
  expect(listUsers).toHaveBeenCalledWith(expect.objectContaining({ recent: true, verification: 'unverified', page: 2, sort: expect.objectContaining({ value: 'most-ips' }) }));
  expect(request.setHeaders).toHaveBeenCalledWith({ 'cache-control': 'private, no-store' });
});

function post(role: string, fields = new URLSearchParams()) {
  const url = new URL('http://localhost/moderation/users');
  return {
    url, getClientAddress: () => '192.0.2.1', locals: { user: { role, id: 'moderator' } },
    request: new Request(url, { method: 'POST', body: fields }),
  } as unknown as Parameters<typeof actions.delete>[0];
}

const user = 'f0aa81e7-ad9b-4927-a72a-b4d63c5f3027';

it('only accepts valid permission changes from admins', async () => {
  const valid = { user, previousRole: 'user', role: 'curator' };
  await expect(actions.access(post('curator', new URLSearchParams(valid)))).rejects.toMatchObject({ status: 403 });
  const self = post('admin', new URLSearchParams(valid));
  self.locals.user!.id = user;
  expect(await actions.access(self)).toMatchObject({ status: 403 });
  const invalid: Record<string, string>[] = [{ user: '' }, { role: 'unknown' }, { language: 'unknown' },
    { role: 'admin', language: 'hi' }, { role: 'staff', language: 'ru' }];
  for (const field of invalid) {
    const values = new URLSearchParams({ ...valid, ...field });
    expect(await actions.access(post('admin', values))).toMatchObject({ status: 400 });
  }
  expect(setUserRole).not.toHaveBeenCalled();
});

it('allows admins to assign Staff without grants and blocks Staff from managing users', async () => {
  const fields = new URLSearchParams({ user, previousRole: 'user', role: 'staff' });
  await expect(load(event('staff'))).rejects.toMatchObject({ status: 403 });
  await expect(actions.access(post('staff', fields))).rejects.toMatchObject({ status: 403 });
  await expect(actions.delete(post('staff', fields))).rejects.toMatchObject({ status: 403 });
  await actions.access(post('admin', fields));
  expect(setUserRole).toHaveBeenCalledWith(user, 'staff', {
    adminId: 'moderator', previousRole: 'user', previousLanguages: [], languages: [],
  });
});

it('saves the role and selected languages together, including clearing all grants', async () => {
  const fields = new URLSearchParams({ user, previousRole: 'user', role: 'curator', language: 'hi' });
  fields.append('language', 'ru');
  expect(await actions.access(post('admin', fields))).toMatchObject({ notice: 'Permissions saved.' });
  expect(setUserRole).toHaveBeenCalledWith(user, 'curator', {
    adminId: 'moderator', previousRole: 'user', previousLanguages: [], languages: ['hi', 'ru'],
  });
  fields.set('previousRole', 'curator');
  fields.append('previousLanguage', 'hi');
  fields.append('previousLanguage', 'ru');
  fields.delete('language');
  await actions.access(post('admin', fields));
  expect(setUserRole).toHaveBeenLastCalledWith(user, 'curator', {
    adminId: 'moderator', previousRole: 'curator', previousLanguages: ['hi', 'ru'], languages: [],
  });
});

it('returns the last admin error to the permission editor', async () => {
  vi.mocked(setUserRole).mockRejectedValueOnce(new LastAdminError());
  const fields = new URLSearchParams({ user, previousRole: 'admin', role: 'user' });
  expect(await actions.access(post('admin', fields))).toMatchObject({
    status: 409, data: { message: 'At least one admin must remain.' },
  });
});

it('rejects direct delete and review submissions from a curator', async () => {
  await expect(actions.delete(post('curator'))).rejects.toMatchObject({ status: 403 });
  await expect(actions.review(post('curator'))).rejects.toMatchObject({ status: 403 });
  expect(deleteReviewedUsers).not.toHaveBeenCalled();
  expect(reviewDeletion).not.toHaveBeenCalled();
});

it('requires explicit account IDs and confirmation for deletion', async () => {
  const fields = new URLSearchParams({ network: 'a'.repeat(64), confirm: 'delete' });
  expect(await actions.delete(post('admin', fields))).toMatchObject({ status: 400 });
  expect(deleteReviewedUsers).not.toHaveBeenCalled();
});

it('requires admin access and the full network key for block changes', async () => {
  for (const action of [actions.block, actions.unblock]) {
    await expect(action(post('curator'))).rejects.toMatchObject({ status: 403 });
    expect(await action(post('admin', new URLSearchParams({ network: '013384cc6c23' })))).toMatchObject({ status: 400 });
  }
  const ownKey = networkKey(() => '192.0.2.1')!;
  expect(await actions.block(post('admin', new URLSearchParams({ network: ownKey })))).toMatchObject({ status: 400 });
  expect(blockNetwork).not.toHaveBeenCalled();
  expect(unblockNetwork).not.toHaveBeenCalled();
  const key = networkKey(() => '192.0.2.8')!;
  await actions.block(post('admin', new URLSearchParams({ network: key })));
  await actions.unblock(post('admin', new URLSearchParams({ network: key })));
  expect(blockNetwork).toHaveBeenCalledWith(key);
  expect(unblockNetwork).toHaveBeenCalledWith(key);
});
