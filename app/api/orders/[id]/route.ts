import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asId, asNumber, asStatus, readJsonObject, routeError, serverError } from '@/lib/api-utils';
import { getLoyaltySettings, redeemPoints, refundPoints, releaseOrderPoints } from '@/lib/loyalty';
import { getItemsByOrder } from '@/lib/order-details';
import { pickColumns } from '@/lib/pick-columns';
import { orderItems, orders, pickupLocations, user } from '@/lib/schema';
import { moveStock } from '@/lib/stock';
import { getStockManagementSettingDirect } from '@/lib/stockManagement';
import { safeUserColumns } from '@/lib/user-columns';

type Context = { params: Promise<{ id: string }> };

async function loadOrder(orderId: string) {
  const [[row], itemsByOrder] = await Promise.all([
    db
      .select({ order: orders, user: safeUserColumns, pickupLocation: pickupLocations })
      .from(orders)
      .leftJoin(user, eq(orders.userId, user.id))
      .leftJoin(pickupLocations, eq(orders.pickupLocationId, pickupLocations.id))
      .where(eq(orders.id, orderId))
      .limit(1),
    getItemsByOrder([orderId]),
  ]);
  if (!row) return null;
  return { ...row.order, user: row.user, pickupLocation: row.pickupLocation, items: itemsByOrder.get(orderId) ?? [] };
}

export async function GET(_req: NextRequest, { params }: Context) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const order = await loadOrder((await params).id);
    return order ? NextResponse.json(order) : NextResponse.json({ error: 'Order not found' }, { status: 404 });
  } catch (error) {
    return serverError('orders', error, 'Failed to fetch order');
  }
}

/**
 * Update an order. The order row is locked first and every consequence (stock,
 * points, total) is derived from the state in the database, so repeating or
 * double-clicking a status change has no further effect.
 */
export async function PUT(req: NextRequest, { params }: Context) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const orderId = (await params).id;
    const body = await readJsonObject(req);
    const adminId = auth.admin.id;

    for (const field of ['status', 'paymentStatus', 'fulfillmentStatus', 'deliveryStatus', 'orderType']) {
      if (body[field] !== undefined && !asStatus(body[field])) throw new InputError(`Invalid value for ${field}`);
    }
    for (const field of ['shippingAmount', 'discountAmount', 'pointsDiscountAmount', 'pointsToRedeem']) {
      if (body[field] !== undefined && asNumber(body[field], 0, 99_999_999) === null) {
        throw new InputError(`Invalid value for ${field}`);
      }
    }
    const changes = pickColumns(orders, body, [
      'status', 'paymentStatus', 'fulfillmentStatus', 'shippingAmount', 'discountAmount', 'notes', 'shippingMethod',
      'trackingNumber', 'cancelReason', 'deliveryStatus', 'orderType', 'pointsToRedeem', 'pointsDiscountAmount',
    ]);
    const [stockManaged, loyalty] = await Promise.all([getStockManagementSettingDirect(), getLoyaltySettings()]);

    await db.transaction(async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1).for('update');
      if (!order) throw new InputError('Order not found', 404);

      const status = changes.status ?? order.status;
      const wasCancelled = order.status === 'cancelled';
      const isCancelled = status === 'cancelled';

      if (stockManaged && wasCancelled !== isCancelled) {
        const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
        await moveStock(tx, lines, isCancelled ? 'in' : 'out', {
          reason: isCancelled ? 'Order Cancelled - Stock Restored' : 'Order Reopened - Stock Sold',
          reference: order.orderNumber,
          notes: `Status changed from ${order.status} to ${status}`,
          adminId,
        });
      }

      // total = subtotal - discount - points discount + tax + shipping
      const pointsDiscount = Number(changes.pointsDiscountAmount ?? order.pointsDiscountAmount ?? 0);
      const amountsChanged =
        changes.shippingAmount !== undefined ||
        changes.discountAmount !== undefined ||
        changes.pointsDiscountAmount !== undefined;
      const total = Math.max(
        0,
        Number(order.subtotal) -
          Number(changes.discountAmount ?? order.discountAmount ?? 0) -
          pointsDiscount +
          Number(order.taxAmount ?? 0) +
          Number(changes.shippingAmount ?? order.shippingAmount ?? 0)
      );

      await tx
        .update(orders)
        .set({
          ...changes,
          ...(body.assignedDriverId !== undefined ? { assignedDriverId: asId(body.assignedDriverId) } : {}),
          ...(body.pickupLocationId !== undefined ? { pickupLocationId: asId(body.pickupLocationId) } : {}),
          ...(amountsChanged ? { totalAmount: total.toFixed(2) } : {}),
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId));

      if (!order.userId) {
        if ((changes.pointsToRedeem ?? 0) > 0) throw new InputError('Points can only be used by a registered customer');
        return;
      }

      const difference = (changes.pointsToRedeem ?? order.pointsToRedeem ?? 0) - (order.pointsToRedeem ?? 0);
      if (difference > 0) {
        if (!loyalty.enabled) throw new InputError('The loyalty programme is switched off');
        await redeemPoints(tx, {
          userId: order.userId,
          orderId,
          points: difference,
          discount: Math.max(0, pointsDiscount - Number(order.pointsDiscountAmount ?? 0)),
          description: `Additional redemption for order #${order.orderNumber}`,
          adminId,
        });
      } else if (difference < 0) {
        await refundPoints(tx, {
          userId: order.userId,
          orderId,
          points: -difference,
          description: `Points refund for order #${order.orderNumber} adjustment`,
          adminId,
        });
      }

      // Points become spendable once the order is completed or delivered. Only pending
      // points are released, so this has an effect once per order.
      const delivered = (changes.deliveryStatus ?? order.deliveryStatus) === 'delivered';
      if (!isCancelled && (status === 'completed' || delivered)) {
        await releaseOrderPoints(tx, order.userId, orderId);
      }
    });

    return NextResponse.json(await loadOrder(orderId));
  } catch (error) {
    return routeError('orders', error, 'Failed to update order');
  }
}

export async function DELETE(_req: NextRequest, { params }: Context) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const orderId = (await params).id;
    const stockManaged = await getStockManagementSettingDirect();

    await db.transaction(async (tx) => {
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1).for('update');
      if (!order) throw new InputError('Order not found', 404);

      // The stock of a cancelled order has already been put back.
      if (stockManaged && order.status !== 'cancelled') {
        const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, orderId));
        await moveStock(tx, lines, 'in', {
          reason: 'Order Deleted - Stock Restored',
          reference: order.orderNumber,
          notes: `Order ${order.orderNumber} was deleted`,
          adminId: auth.admin.id,
        });
      }

      await tx.delete(orderItems).where(eq(orderItems.orderId, orderId));
      await tx.delete(orders).where(eq(orders.id, orderId));
    });

    return NextResponse.json({ message: 'Order deleted successfully' });
  } catch (error) {
    return routeError('orders', error, 'Failed to delete order');
  }
}
