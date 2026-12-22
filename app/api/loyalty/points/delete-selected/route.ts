import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asId, badRequest, readJsonObject, routeError } from '@/lib/api-utils';
import { loyaltyPointsHistory, userLoyaltyPoints } from '@/lib/schema';
import { eq, inArray, and } from 'drizzle-orm';

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    const userId = asId(body.userId);
    const historyIds = Array.isArray(body.historyIds) ? body.historyIds.map(asId).filter((id) => id !== null) : [];
    if (!userId || historyIds.length === 0 || historyIds.length > 1000) {
      return badRequest('User ID and history IDs are required');
    }

    const deletedCount = await db.transaction(async (tx) => {
      const [account] = await tx
        .select()
        .from(userLoyaltyPoints)
        .where(eq(userLoyaltyPoints.userId, userId))
        .limit(1)
        .for('update');
      const selected = and(eq(loyaltyPointsHistory.userId, userId), inArray(loyaltyPointsHistory.id, historyIds));
      const records = await tx.select().from(loyaltyPointsHistory).where(selected).for('update');
      if (records.length === 0) throw new InputError('No records found to delete', 404);

      // Undo what the deleted records did to the totals
      let earned = 0;
      let redeemed = 0;
      let available = 0;
      let pending = 0;
      for (const record of records) {
        if (record.transactionType === 'earned' && !record.isExpired) {
          earned += record.points;
          if (record.status === 'available') available += record.points;
          if (record.status === 'pending') pending += record.points;
        } else if (record.transactionType === 'redeemed') {
          redeemed += Math.abs(record.points);
          available -= Math.abs(record.points);
        }
      }

      await tx.delete(loyaltyPointsHistory).where(selected);
      if (account) {
        await tx
          .update(userLoyaltyPoints)
          .set({
            totalPointsEarned: Math.max(0, (account.totalPointsEarned || 0) - earned),
            totalPointsRedeemed: Math.max(0, (account.totalPointsRedeemed || 0) - redeemed),
            availablePoints: Math.max(0, (account.availablePoints || 0) - available),
            pendingPoints: Math.max(0, (account.pendingPoints || 0) - pending),
            updatedAt: new Date(),
          })
          .where(eq(userLoyaltyPoints.id, account.id));
      }
      return records.length;
    });

    return NextResponse.json({
      success: true,
      message: `${deletedCount} points history record(s) deleted successfully`,
      deletedCount,
    });
  } catch (error) {
    return routeError('loyalty/points', error, 'Failed to delete selected points history');
  }
}
