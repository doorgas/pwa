import { createHash } from 'crypto';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { adminUsers } from '@/lib/schema';

export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  roleId: string;
  /** Changes whenever the password changes; sessions carry a copy. */
  passwordStamp: string;
}

const CACHE_MS = 15_000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { admin: AdminUser | null; until: number }>();

export const passwordStamp = (hash: string) => createHash('sha256').update(hash).digest('hex').slice(0, 16);

/** The admin account behind a session, re-read from the database at most every 15 seconds. */
export async function getAdminUser(id: string, fresh = false): Promise<AdminUser | null> {
  const now = Date.now();
  const hit = cache.get(id);
  if (!fresh && hit && hit.until > now) return hit.admin;

  const [row] = await db
    .select({
      id: adminUsers.id,
      email: adminUsers.email,
      name: adminUsers.name,
      roleId: adminUsers.roleId,
      password: adminUsers.password,
    })
    .from(adminUsers)
    .where(eq(adminUsers.id, id))
    .limit(1);

  const admin = row
    ? { id: row.id, email: row.email, name: row.name, roleId: row.roleId, passwordStamp: passwordStamp(row.password) }
    : null;
  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(id, { admin, until: now + CACHE_MS });
  return admin;
}

/** Call after changing or deleting an admin so the change applies at once on this instance. */
export function forgetAdminUser(id: string) {
  cache.delete(id);
}
