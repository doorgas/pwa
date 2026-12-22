import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { asId, badRequest, serverError } from '@/lib/api-utils';
import { userLoyaltyPoints } from '@/lib/schema';

/** The points balance of one customer. */
export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const userId = asId(new URL(req.url).searchParams.get('userId'));
  if (!userId) return badRequest('userId is required');

  try {
    const [points] = await db.select().from(userLoyaltyPoints).where(eq(userLoyaltyPoints.userId, userId)).limit(1);
    return NextResponse.json({
      success: true,
      points: {
        availablePoints: points?.availablePoints || 0,
        pendingPoints: points?.pendingPoints || 0,
        totalPointsEarned: points?.totalPointsEarned || 0,
        totalPointsRedeemed: points?.totalPointsRedeemed || 0,
      },
    });
  } catch (error) {
    return serverError('loyalty/points-simple', error, 'Failed to get user points');
  }
}
