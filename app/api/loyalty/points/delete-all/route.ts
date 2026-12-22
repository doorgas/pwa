import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { userLoyaltyPoints, loyaltyPointsHistory } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'User ID is required' },
        { status: 400 }
      );
    }

    // History and balance go together
    await db.transaction(async (tx) => {
      await tx.delete(userLoyaltyPoints).where(eq(userLoyaltyPoints.userId, userId));
      await tx.delete(loyaltyPointsHistory).where(eq(loyaltyPointsHistory.userId, userId));
    });

    return NextResponse.json({ 
      success: true, 
      message: 'All points history deleted successfully' 
    });
  } catch (error) {
    console.error('Error deleting points history:', error);
    return NextResponse.json(
      { success: false, error: 'Failed to delete points history' },
      { status: 500 }
    );
  }
}