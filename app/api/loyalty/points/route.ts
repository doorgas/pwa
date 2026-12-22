import { NextRequest, NextResponse } from 'next/server';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asId, asNumber, asString, badRequest, readJsonObject, routeError, serverError } from '@/lib/api-utils';
import { adjustPoints, expirePoints, getLoyaltySettings } from '@/lib/loyalty';
import { loyaltyPointsHistory, userLoyaltyPoints } from '@/lib/schema';

/**
 * Corrections by an admin. Points for orders are awarded, released, redeemed
 * and refunded by the order routes, together with the order itself.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    if (!(await getLoyaltySettings()).enabled) return badRequest('Loyalty points system is disabled');

    switch (body.action) {
      case 'manual_adjustment': {
        const userId = asId(body.userId);
        const points = asNumber(body.points, -10_000_000, 10_000_000);
        const reason = asString(body.reason, 1000);
        if (!userId || !points || !Number.isInteger(points)) throw new InputError('A customer and a number of points are required');
        if (!reason) throw new InputError('A reason is required');

        const result = await db.transaction((tx) => adjustPoints(tx, { userId, points, reason, adminId: auth.admin.id }));
        return NextResponse.json({
          success: true,
          message: `Manual adjustment of ${result.applied} points completed`,
          pointsAdjusted: result.applied,
          newBalance: result.balance,
        });
      }

      case 'expire_points': {
        const result = await expirePoints();
        return NextResponse.json({ success: true, message: `Expired ${result.expiredRecords} point records`, ...result });
      }

      default:
        return badRequest('Invalid action');
    }
  } catch (error) {
    return routeError('loyalty/points', error, 'Failed to process loyalty points');
  }
}

/** Balance and recent history of one customer. Read-only. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const userId = asId(new URL(req.url).searchParams.get('userId'));
  if (!userId) return badRequest('User ID is required');

  try {
    const now = new Date();
    const inThirtyDays = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const [[points], history, expiringSoon, [saved]] = await Promise.all([
      db.select().from(userLoyaltyPoints).where(eq(userLoyaltyPoints.userId, userId)).limit(1),
      db
        .select()
        .from(loyaltyPointsHistory)
        .where(eq(loyaltyPointsHistory.userId, userId))
        .orderBy(desc(loyaltyPointsHistory.createdAt))
        .limit(50),
      db
        .select()
        .from(loyaltyPointsHistory)
        .where(
          and(
            eq(loyaltyPointsHistory.userId, userId),
            eq(loyaltyPointsHistory.transactionType, 'earned'),
            eq(loyaltyPointsHistory.isExpired, false),
            gte(loyaltyPointsHistory.expiresAt, now),
            lte(loyaltyPointsHistory.expiresAt, inThirtyDays)
          )
        ),
      db
        .select({ total: sql<string | null>`SUM(${loyaltyPointsHistory.discountAmount})` })
        .from(loyaltyPointsHistory)
        .where(
          and(
            eq(loyaltyPointsHistory.userId, userId),
            eq(loyaltyPointsHistory.transactionType, 'redeemed'),
            sql`${loyaltyPointsHistory.discountAmount} > 0`
          )
        ),
    ]);
    const pointsExpiringSoon = expiringSoon.reduce((sum, row) => sum + row.points, 0);

    return NextResponse.json({
      success: true,
      points: points
        ? { ...points, pointsExpiringSoon }
        : { totalPointsEarned: 0, totalPointsRedeemed: 0, availablePoints: 0, pendingPoints: 0, pointsExpiringSoon },
      totalMoneySaved: saved?.total || 0,
      history,
      expiringSoon,
    });
  } catch (error) {
    return serverError('loyalty/points', error, 'Failed to fetch loyalty points');
  }
}
