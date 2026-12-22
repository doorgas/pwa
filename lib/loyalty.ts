import { and, asc, eq, inArray, lte, sql } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { db } from '@/lib/db';
import { loyaltyPointsHistory, settings, user, userLoyaltyPoints } from '@/lib/schema';
import { InputError } from '@/lib/api-utils';
import type { Tx } from '@/lib/stock';

/**
 * Loyalty points. Everything that changes a balance runs inside a transaction
 * with the account row locked, so parallel requests cannot spend or release the
 * same points twice.
 */
export interface LoyaltySettings {
  enabled: boolean;
  earningRate: number;
  earningBasis: string;
  minimumOrder: number;
  redemptionMinimum: number;
}

export async function getLoyaltySettings(executor: Pick<typeof db, 'select'> = db): Promise<LoyaltySettings> {
  const rows = await executor
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(
      inArray(settings.key, [
        'loyalty_enabled',
        'points_earning_rate',
        'points_earning_basis',
        'points_minimum_order',
        'points_redemption_minimum',
      ])
    );
  const values = new Map(rows.map((row) => [row.key, row.value]));
  // As in the storefront, 0 or an unusable number means "use the default".
  const number = (key: string, fallback: number) => Number.parseFloat(values.get(key) ?? '') || fallback;
  return {
    enabled: values.get('loyalty_enabled') === 'true',
    earningRate: number('points_earning_rate', 1),
    earningBasis: values.get('points_earning_basis') || 'subtotal',
    minimumOrder: number('points_minimum_order', 0),
    redemptionMinimum: number('points_redemption_minimum', 100),
  };
}

/** Lock (and if needed create) the loyalty account of a customer. */
async function lockAccount(tx: Tx, userId: string) {
  const read = () =>
    tx
      .select()
      .from(userLoyaltyPoints)
      .where(eq(userLoyaltyPoints.userId, userId))
      .orderBy(asc(userLoyaltyPoints.createdAt), asc(userLoyaltyPoints.id))
      .limit(1)
      .for('update');

  let [account] = await read();
  if (!account) {
    // Lock the customer first: two requests must not both create an account.
    const [customer] = await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for('update');
    if (!customer) throw new InputError('Customer not found', 404);
    [account] = await read();
    if (!account) {
      const now = new Date();
      await tx.insert(userLoyaltyPoints).values({
        id: randomUUID(),
        userId,
        totalPointsEarned: 0,
        totalPointsRedeemed: 0,
        availablePoints: 0,
        pendingPoints: 0,
        pointsExpiringSoon: 0,
        createdAt: now,
        updatedAt: now,
      });
      [account] = await read();
    }
  }
  return {
    id: account.id,
    available: account.availablePoints || 0,
    pending: account.pendingPoints || 0,
    earned: account.totalPointsEarned || 0,
    redeemed: account.totalPointsRedeemed || 0,
  };
}

/** Points for a new order: pending until the order is completed. */
export async function awardOrderPoints(
  tx: Tx,
  order: { userId: string; orderId: string; orderNumber: string; total: number; subtotal: number; completed: boolean },
  loyalty: LoyaltySettings
) {
  if (!loyalty.enabled) return;
  const base = loyalty.earningBasis === 'total' ? order.total : order.subtotal;
  const points = Math.floor(base * loyalty.earningRate + 1e-9);
  if (points <= 0 || base < loyalty.minimumOrder) return;

  const now = new Date();
  const account = await lockAccount(tx, order.userId);
  const available = account.available + (order.completed ? points : 0);
  await tx
    .update(userLoyaltyPoints)
    .set({
      totalPointsEarned: account.earned + points,
      availablePoints: available,
      pendingPoints: account.pending + (order.completed ? 0 : points),
      lastEarnedAt: now,
      updatedAt: now,
    })
    .where(eq(userLoyaltyPoints.id, account.id));
  await tx.insert(loyaltyPointsHistory).values({
    id: randomUUID(),
    userId: order.userId,
    orderId: order.orderId,
    transactionType: 'earned',
    status: order.completed ? 'available' : 'pending',
    points,
    pointsBalance: available,
    description: `Points earned from order #${order.orderNumber}`,
    orderAmount: order.total.toFixed(2),
    createdAt: now,
  });
}

/** Make the pending points of an order spendable. Safe to call repeatedly. */
export async function releaseOrderPoints(tx: Tx, userId: string, orderId: string) {
  const pending = and(
    eq(loyaltyPointsHistory.userId, userId),
    eq(loyaltyPointsHistory.orderId, orderId),
    eq(loyaltyPointsHistory.transactionType, 'earned'),
    eq(loyaltyPointsHistory.status, 'pending')
  );
  const rows = await tx.select({ points: loyaltyPointsHistory.points }).from(loyaltyPointsHistory).where(pending).for('update');
  const total = rows.reduce((sum, row) => sum + row.points, 0);
  if (total <= 0) return;

  const account = await lockAccount(tx, userId);
  await tx
    .update(userLoyaltyPoints)
    .set({
      availablePoints: account.available + total,
      pendingPoints: Math.max(0, account.pending - total),
      updatedAt: new Date(),
    })
    .where(eq(userLoyaltyPoints.id, account.id));
  await tx
    .update(loyaltyPointsHistory)
    .set({ status: 'available', pointsBalance: account.available + total })
    .where(pending);
}

/** Spend points on an order. Throws (and so refuses the order) when the balance is too low. */
export async function redeemPoints(
  tx: Tx,
  input: { userId: string; orderId: string; points: number; discount: number; description: string; adminId: string }
) {
  const now = new Date();
  const account = await lockAccount(tx, input.userId);
  if (account.available < input.points) {
    throw new InputError(`Not enough loyalty points. Available: ${account.available}, requested: ${input.points}`);
  }
  const balance = account.available - input.points;
  await tx
    .update(userLoyaltyPoints)
    .set({
      totalPointsRedeemed: account.redeemed + input.points,
      availablePoints: balance,
      lastRedeemedAt: now,
      updatedAt: now,
    })
    .where(eq(userLoyaltyPoints.id, account.id));
  await tx.insert(loyaltyPointsHistory).values({
    id: randomUUID(),
    userId: input.userId,
    orderId: input.orderId,
    transactionType: 'redeemed',
    status: 'available',
    points: -input.points,
    pointsBalance: balance,
    description: input.description,
    discountAmount: input.discount.toFixed(2),
    processedBy: input.adminId,
    metadata: { pointsToRedeem: input.points, discountAmount: input.discount },
    createdAt: now,
  });
}

/** Give back points that were spent on an order. */
export async function refundPoints(
  tx: Tx,
  input: { userId: string; orderId: string; points: number; description: string; adminId: string }
) {
  const now = new Date();
  const account = await lockAccount(tx, input.userId);
  const balance = account.available + input.points;
  await tx
    .update(userLoyaltyPoints)
    .set({
      availablePoints: balance,
      totalPointsRedeemed: Math.max(0, account.redeemed - input.points),
      updatedAt: now,
    })
    .where(eq(userLoyaltyPoints.id, account.id));
  await tx.insert(loyaltyPointsHistory).values({
    id: randomUUID(),
    userId: input.userId,
    orderId: input.orderId,
    transactionType: 'manual_adjustment',
    status: 'available',
    points: input.points,
    pointsBalance: balance,
    description: input.description,
    processedBy: input.adminId,
    metadata: { adjustmentType: 'refund', previousBalance: account.available },
    createdAt: now,
  });
}

/** A correction by an admin; the balance never goes below zero. */
export async function adjustPoints(
  tx: Tx,
  input: { userId: string; points: number; reason: string; adminId: string }
): Promise<{ applied: number; balance: number }> {
  const now = new Date();
  const account = await lockAccount(tx, input.userId);
  const balance = Math.max(0, account.available + input.points);
  const applied = balance - account.available;
  await tx
    .update(userLoyaltyPoints)
    .set({
      availablePoints: balance,
      ...(applied > 0 ? { totalPointsEarned: account.earned + applied, lastEarnedAt: now } : {}),
      ...(applied < 0 ? { totalPointsRedeemed: account.redeemed - applied, lastRedeemedAt: now } : {}),
      updatedAt: now,
    })
    .where(eq(userLoyaltyPoints.id, account.id));
  await tx.insert(loyaltyPointsHistory).values({
    id: randomUUID(),
    userId: input.userId,
    transactionType: 'manual_adjustment',
    status: 'available',
    points: applied,
    pointsBalance: balance,
    description: input.reason,
    processedBy: input.adminId,
    metadata: { adjustmentType: applied >= 0 ? 'credit' : 'debit', previousBalance: account.available },
    createdAt: now,
  });
  return { applied, balance };
}

/** Expire points whose date has passed. Pending points are left alone: they were never spendable. */
export async function expirePoints(): Promise<{ expiredRecords: number; affectedUsers: number }> {
  const now = new Date();
  const due = and(
    eq(loyaltyPointsHistory.transactionType, 'earned'),
    eq(loyaltyPointsHistory.status, 'available'),
    eq(loyaltyPointsHistory.isExpired, false),
    lte(loyaltyPointsHistory.expiresAt, now)
  );
  const customers = await db.selectDistinct({ userId: loyaltyPointsHistory.userId }).from(loyaltyPointsHistory).where(due);

  let expiredRecords = 0;
  let affectedUsers = 0;
  for (const { userId } of customers) {
    await db.transaction(async (tx) => {
      const account = await lockAccount(tx, userId);
      const mine = and(due, eq(loyaltyPointsHistory.userId, userId));
      const rows = await tx.select({ points: loyaltyPointsHistory.points }).from(loyaltyPointsHistory).where(mine).for('update');
      if (rows.length === 0) return;
      await tx.update(loyaltyPointsHistory).set({ isExpired: true }).where(mine);

      // The oldest points are spent first, so only what is left of the expired ones goes:
      // never more than the part of the balance that newer points do not cover.
      const [valid] = await tx
        .select({ total: sql<string>`COALESCE(SUM(${loyaltyPointsHistory.points}), 0)` })
        .from(loyaltyPointsHistory)
        .where(
          and(
            eq(loyaltyPointsHistory.userId, userId),
            inArray(loyaltyPointsHistory.transactionType, ['earned', 'manual_adjustment']),
            eq(loyaltyPointsHistory.status, 'available'),
            eq(loyaltyPointsHistory.isExpired, false),
            sql`${loyaltyPointsHistory.points} > 0`
          )
        );
      const expired = rows.reduce((sum, row) => sum + row.points, 0);
      const lost = Math.min(expired, Math.max(0, account.available - Number(valid.total)));
      expiredRecords += rows.length;
      affectedUsers += 1;
      if (lost <= 0) return;

      await tx
        .update(userLoyaltyPoints)
        .set({ availablePoints: account.available - lost, updatedAt: now })
        .where(eq(userLoyaltyPoints.id, account.id));
      await tx.insert(loyaltyPointsHistory).values({
        id: randomUUID(),
        userId,
        transactionType: 'expired',
        status: 'expired',
        points: -lost,
        pointsBalance: account.available - lost,
        description: 'Points expired',
        isExpired: true,
        createdAt: now,
      });
    });
  }
  return { expiredRecords, affectedUsers };
}
