import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { desc, eq, lt, not, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { blockedNetworks, deletedSignupNetworks, passwordFailures, signupHoneypotHits, signupRetries, signupWindows, userNetworks } from '../db/schema.js';
import { AUTH_SECRET } from '../env.js';

// An old address only expires once the same account has logged in elsewhere.
// Break timestamp ties consistently so exactly one latest address survives.
export const retainedNetwork = sql<boolean>`(
  ${userNetworks.signupAt} is not null
  or ${userNetworks.lastSeenAt} >= now() - interval '30 days'
  or not exists (
    select 1 from ${userNetworks} as newer
    where newer.user_id = ${userNetworks.userId}
      and (newer.last_seen_at, newer.network) > (${userNetworks.lastSeenAt}, ${userNetworks.network})
  )
)`;

export const deletedSignupExpiry = sql`statement_timestamp() + interval '30 days'`;

export const honeypotCutoff = sql`date_trunc('minute', statement_timestamp()) - interval '24 hours'`;

// Keep today and the preceding six UTC dates, matching the moderation counts.
export const signupRetryCutoff = sql`(now() at time zone 'UTC')::date - 6`;

export function networkKey(getClientAddress: () => string): string | null {
  let address: string;
  try {
    address = getClientAddress();
  } catch {
    return null;
  }
  const family = isIP(address);
  if (!family) return null;
  if (family === 6) {
    address = new URL(`http://[${address.split('%')[0]}]/`).hostname.slice(1, -1);
    // Some servers expose IPv4 peers as IPv4-mapped IPv6 addresses.
    const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(address);
    if (mapped) {
      const high = parseInt(mapped[1]!, 16), low = parseInt(mapped[2]!, 16);
      address = [high >> 8, high & 255, low >> 8, low & 255].join('.');
    }
  }
  return createHmac('sha256', AUTH_SECRET).update('user-network\0' + address).digest('hex');
}

export async function recordLoginNetwork(userId: string, getClientAddress: () => string) {
  const network = networkKey(getClientAddress);
  if (!network) return;
  const now = sql`statement_timestamp()`;
  await db.insert(userNetworks).values({ userId, network, lastSeenAt: now })
    .onConflictDoUpdate({
      target: [userNetworks.userId, userNetworks.network],
      set: {
        lastSeenAt: sql`greatest(${userNetworks.lastSeenAt}, ${now})`,
      },
    });
}

export async function purgeExpiredAuthActivity() {
  await db.delete(userNetworks).where(not(retainedNetwork));
  await db.delete(signupHoneypotHits).where(lt(signupHoneypotHits.minute, honeypotCutoff));
  await db.delete(signupRetries).where(lt(signupRetries.day, signupRetryCutoff));
  await db.delete(signupWindows).where(lt(signupWindows.expiresAt, sql`now()`));
  await db.delete(deletedSignupNetworks).where(lt(deletedSignupNetworks.expiresAt, sql`now()`));
  await db.delete(passwordFailures).where(lt(passwordFailures.expiresAt, sql`now()`));
}

export async function isNetworkBlocked(network: string) {
  return (await db.$count(blockedNetworks, eq(blockedNetworks.network, network))) > 0;
}

export function listBlockedNetworks() {
  return db.select().from(blockedNetworks).orderBy(desc(blockedNetworks.blockedAt), blockedNetworks.network);
}

export function blockNetwork(network: string) {
  return db.insert(blockedNetworks).values({ network }).onConflictDoNothing();
}

export function unblockNetwork(network: string) {
  return db.delete(blockedNetworks).where(eq(blockedNetworks.network, network));
}
