import { NextRequest, NextResponse } from 'next/server';
import { inArray, isNotNull } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { badRequest, readJsonObject, serverError } from '@/lib/api-utils';
import { loyaltyPointsHistory, orderItems, orders, stockMovements } from '@/lib/schema';

/**
 * Delete every order with its items, stock movements and points history.
 * There is no way back, so the caller has to spell out what it wants.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = await readJsonObject(req);
  if (body.confirm !== 'DELETE ALL ORDERS') return badRequest('Confirmation is missing');

  try {
    await db.transaction(async (tx) => {
      // Only records that belong to orders: manual point adjustments and stock takes stay.
      await tx.delete(loyaltyPointsHistory).where(isNotNull(loyaltyPointsHistory.orderId));
      await tx
        .delete(stockMovements)
        .where(inArray(stockMovements.reference, tx.select({ orderNumber: orders.orderNumber }).from(orders)));
      await tx.delete(orderItems);
      await tx.delete(orders);
    });
    console.warn(`[orders/delete-all] all orders deleted by admin ${auth.admin.id}`);

    return NextResponse.json({ success: true, message: 'All orders and related data deleted successfully' });
  } catch (error) {
    return serverError('orders/delete-all', error, 'Failed to delete all orders');
  }
}
