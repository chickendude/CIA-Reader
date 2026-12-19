/**
 * Admin controls for role + curator-language assignments.
 *
 * Kept separate from `permissions.ts` because those are read-side
 * checks; these are write-side ops reachable only by admins. Tests mock
 * the db surface so neither file touches Postgres directly in CI.
 */
import { and, eq, or } from 'drizzle-orm';

import { db, schema, type DB } from '../db/index.js';
import { ForbiddenError, requireAdmin } from './permissions.js';
import type { User } from '../db/schema.js';
import type { LanguageCode } from '@ciareader/shared-types';

export class UserNotFoundError extends Error {
  constructor(public readonly userId: string) {
    super(`User ${userId} not found`);
    this.name = 'UserNotFoundError';
  }
}

export class LastAdminError extends Error {
  constructor() {
    super('Cannot demote the last admin');
    this.name = 'LastAdminError';
  }
}

type Connection = Pick<DB, 'select' | 'insert' | 'delete'>;
type AccessEdit = {
  adminId: string;
  previousRole: User['role'];
  previousLanguages: LanguageCode[];
  languages: LanguageCode[];
};

export class AccessChangedError extends Error {}

export async function setUserRole(userId: string, role: User['role'], edit?: AccessEdit): Promise<User> {
  return db.transaction(async tx => {
    const { users } = schema;
    // Lock in a consistent order so simultaneous demotions cannot remove both remaining admins.
    const accounts = await tx.select({ id: users.id, role: users.role }).from(users)
      .where(or(eq(users.id, userId), eq(users.role, 'admin'))).orderBy(users.id).for('update');
    if (edit) requireAdmin(accounts.find(a => a.id === edit.adminId));
    const existing = accounts.find(a => a.id === userId);
    if (!existing) throw new UserNotFoundError(userId);
    // The directory protects the same accounts from edits and deletion.
    if (edit && existing.role === 'admin') throw new ForbiddenError('Admin accounts are read-only here.');
    if (existing.role === 'admin' && role !== 'admin' && accounts.length === 1) throw new LastAdminError();
    if (edit && existing.role !== edit.previousRole) throw new AccessChangedError();

    if (edit && role === 'curator') {
      const current = await listCuratorLanguages(userId, tx);
      if (current.length !== edit.previousLanguages.length || current.some(l => !edit.previousLanguages.includes(l)))
        throw new AccessChangedError();
      for (const language of current) {
        if (!edit.languages.includes(language)) await revokeCuratorLanguage(userId, language, tx);
      }
      for (const language of edit.languages) {
        if (!current.includes(language)) await grantCuratorLanguage(userId, language, edit.adminId, tx);
      }
    }
    const [updated] = await tx.update(users).set({ role, updatedAt: new Date() })
      .where(eq(users.id, userId)).returning();
    return updated!;
  });
}

export async function grantCuratorLanguage(
  userId: string,
  language: LanguageCode,
  grantedBy: string,
  connection: Connection = db,
): Promise<void> {
  const [existing] = await connection
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .limit(1);
  if (!existing) throw new UserNotFoundError(userId);
  // Upsert so a repeated grant is a no-op rather than a DB error.
  await connection
    .insert(schema.curatorLanguages)
    .values({ userId, language, grantedBy })
    .onConflictDoNothing({
      target: [schema.curatorLanguages.userId, schema.curatorLanguages.language],
    });
}

export async function revokeCuratorLanguage(
  userId: string,
  language: LanguageCode,
  connection: Connection = db,
): Promise<void> {
  await connection
    .delete(schema.curatorLanguages)
    .where(
      and(
        eq(schema.curatorLanguages.userId, userId),
        eq(schema.curatorLanguages.language, language),
      ),
    );
}

export async function listCuratorLanguages(userId: string, connection: Connection = db): Promise<LanguageCode[]> {
  const rows = await connection
    .select({ language: schema.curatorLanguages.language })
    .from(schema.curatorLanguages)
    .where(eq(schema.curatorLanguages.userId, userId));
  return rows.map((r) => r.language as LanguageCode);
}
