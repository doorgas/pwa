import { createHash } from 'crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { verification_tokens } from '@/lib/schema';
import { isContentionError } from '@/lib/db-errors';

/**
 * Database-backed attempt counter for sign-in, so that the limit holds across
 * serverless instances. It uses the `budget:<sha256>` rows of
 * `verification_tokens`, the same bookkeeping format as the storefront; every
 * key used here starts with "admin-login:" so the two apps never share a row.
 */
const BUDGET_MARKER = 'rate-budget';

export async function consumeLoginBudget(key: string, max: number, windowMs: number): Promise<boolean> {
  const identifier = `budget:${createHash('sha256').update(`admin-login:${key}`).digest('hex')}`;
  const now = new Date();
  const row = and(eq(verification_tokens.identifier, identifier), eq(verification_tokens.otp, BUDGET_MARKER));

  // Atomic, so parallel requests cannot overshoot the limit.
  const bump = async () => {
    const [result] = await db
      .update(verification_tokens)
      .set({ token: sql`CAST(CAST(${verification_tokens.token} AS UNSIGNED) + 1 AS CHAR)` })
      .where(and(row, gt(verification_tokens.expires, now), sql`CAST(${verification_tokens.token} AS UNSIGNED) < ${max}`));
    return result.affectedRows >= 1;
  };

  if (await bump()) return true;

  const [open] = await db
    .select({ expires: verification_tokens.expires })
    .from(verification_tokens)
    .where(and(row, gt(verification_tokens.expires, now)))
    .limit(1);
  if (open) return false;

  try {
    await db.transaction(async (tx) => {
      await tx.delete(verification_tokens).where(row);
      await tx.insert(verification_tokens).values({
        identifier,
        token: '1',
        otp: BUDGET_MARKER,
        expires: new Date(now.getTime() + windowMs),
      });
    });
    return true;
  } catch (error) {
    // A parallel request opened the window at the same moment: count against that one.
    if (!isContentionError(error)) throw error;
    return bump();
  }
}
