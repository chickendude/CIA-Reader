// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { expect, it, vi } from 'vitest';
import type { DB } from '../db/index.js';
import * as schema from '../db/schema.js';

const state = vi.hoisted(() => ({ db: undefined as unknown as DB }));
vi.mock('../db/index.js', async () => ({
  get db() { return state.db; },
  schema: await import('../db/schema.js'),
}));

const url = process.env.DATABASE_URL;
const local = url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

it.skipIf(!local)('keeps signup and latest IPs while expiring older logins consistently across moderation', async () => {
  const client = postgres(url!, { max: 1 });
  const rollback = new Error('Roll back IP history fixtures');
  try {
    await expect(drizzle(client, { schema }).transaction(async tx => {
      // Shadow the local tables so cleanup and group pagination only see these fixtures.
      for (const name of ['users', 'user_networks', 'blocked_networks', 'signup_retries', 'signup_honeypot_hits', 'signup_windows', 'deleted_signup_networks', 'password_failures']) {
        const table = sql.identifier(name);
        await tx.execute(sql`create temporary table ${table} (like public.${table} including all) on commit drop`);
      }
      state.db = tx as unknown as DB;
      const { blockNetwork, isNetworkBlocked, networkKey, purgeExpiredAuthActivity, recordLoginNetwork, unblockNetwork } =
        await import('./user-networks.js');
      const { directoryFilters, listIpGroups, listUsers, reviewDeletion } = await import('./user-directory.js');
      const reader = randomUUID(), other = randomUUID();
      await tx.insert(schema.users).values([reader, other].map(id => ({ id, email: id + '@example.invalid' })));
      const origin = () => '2001:db8::1234';
      const signup = networkKey(origin)!;
      const key = () => randomUUID().replaceAll('-', '').repeat(2);
      const latest = key(), expired = key(), boundary = key(), recent = key();
      const daysAgo = (days: number) => sql`now() - ${days} * interval '1 day'`;
      await tx.insert(schema.userNetworks).values([
        { userId: reader, network: signup, signupAt: daysAgo(90), lastSeenAt: daysAgo(90) },
        { userId: reader, network: expired, lastSeenAt: daysAgo(50) },
        { userId: reader, network: latest, lastSeenAt: daysAgo(40) },
        { userId: other, network: signup, lastSeenAt: daysAgo(31) },
        { userId: other, network: boundary, lastSeenAt: daysAgo(30) },
        { userId: other, network: recent, lastSeenAt: daysAgo(3) },
      ]);
      await tx.insert(schema.deletedSignupNetworks).values([
        { network: expired, lastSeenAt: daysAgo(31), expiresAt: daysAgo(1) },
        { network: recent, lastSeenAt: daysAgo(3), expiresAt: sql`now() + interval '27 days'` },
      ]);
      await blockNetwork(expired);
      await tx.update(schema.blockedNetworks).set({ blockedAt: daysAgo(60) })
        .where(eq(schema.blockedNetworks.network, expired));

      // The directory must exclude expired matches even before the next hourly cleanup.
      const filters = directoryFilters(new URL('http://localhost/moderation/users'));
      const matches = async (network: string) => (await listUsers({ ...filters, network })).accounts;
      const [account] = await matches(signup);
      expect(account?.id).toBe(reader);
      expect(account?.networks.map(group => group.network).sort()).toEqual([signup, latest].sort());
      expect(await matches(expired)).toHaveLength(0);
      expect(await reviewDeletion(filters, [], [signup])).toMatchObject([{ id: reader }]);
      const groups = (await listIpGroups(filters)).groups;
      expect(groups.find(g => g.network === signup)).toMatchObject({ members: 1, signups: 1 });
      expect(groups.find(g => g.network === latest)).toMatchObject({ members: 1, signups: 0 });

      const history = async (id: string) => (await tx.select().from(schema.userNetworks)
        .where(eq(schema.userNetworks.userId, id))).map(row => row.network).sort();
      await purgeExpiredAuthActivity();
      expect(await tx.select().from(schema.deletedSignupNetworks)).toMatchObject([{ network: recent }]);
      expect(await history(reader)).toEqual([signup, latest].sort());
      expect(await history(other)).toEqual([boundary, recent].sort());

      // Reusing the signup address replaces the latest login without losing the signup marker.
      await recordLoginNetwork(reader, origin);
      await purgeExpiredAuthActivity();
      expect(await history(reader)).toEqual([signup]);
      expect((await tx.select().from(schema.userNetworks).where(eq(schema.userNetworks.userId, reader)))[0]?.signupAt)
        .toEqual(expect.any(Date));
      // A different login also keeps the signup hash, even if it was last used months ago.
      await tx.update(schema.userNetworks).set({ lastSeenAt: daysAgo(40) }).where(eq(schema.userNetworks.userId, reader));
      await recordLoginNetwork(reader, () => '192.0.2.55');
      await purgeExpiredAuthActivity();
      expect(await history(reader)).toEqual([signup, networkKey(() => '192.0.2.55')!].sort());
      expect(await isNetworkBlocked(expired)).toBe(true);
      await unblockNetwork(expired);
      expect(await isNetworkBlocked(expired)).toBe(false);
      throw rollback;
    })).rejects.toBe(rollback);
  } finally {
    await client.end();
  }
});
