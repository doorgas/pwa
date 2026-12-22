import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asEnum, asOptionalText, readJsonObject, routeError } from '@/lib/api-utils';
import { releaseOrderPoints } from '@/lib/loyalty';
import { pickColumns } from '@/lib/pick-columns';
import { driverAssignmentHistory, driverAssignments, drivers, orders } from '@/lib/schema';

type Context = { params: Promise<{ id: string }> };

const DELIVERY_STATUSES = ['assigned', 'picked_up', 'out_for_delivery', 'delivered', 'failed'] as const;

export async function PUT(req: NextRequest, { params }: Context) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const body = await readJsonObject(req);
    const deliveryStatus = body.deliveryStatus ? asEnum(body.deliveryStatus, DELIVERY_STATUSES) : undefined;
    if (deliveryStatus === null) throw new InputError('Invalid delivery status');
    const details = pickColumns(
      driverAssignments,
      Object.fromEntries(Object.entries(body).filter(([, value]) => value)),
      ['deliveryNotes', 'deliveryProof', 'customerSignature', 'failureReason']
    );

    await db.transaction(async (tx) => {
      const [assignment] = await tx.select().from(driverAssignments).where(eq(driverAssignments.id, id)).limit(1).for('update');
      if (!assignment) throw new InputError('Assignment not found', 404);

      const now = new Date();
      await tx
        .update(driverAssignments)
        .set({
          ...details,
          ...(deliveryStatus ? { deliveryStatus } : {}),
          ...(deliveryStatus === 'picked_up' ? { pickedUpAt: now } : {}),
          ...(deliveryStatus === 'out_for_delivery' ? { outForDeliveryAt: now } : {}),
          ...(deliveryStatus === 'delivered' ? { deliveredAt: now } : {}),
          ...(deliveryStatus === 'failed' ? { failedAt: now } : {}),
          updatedAt: now,
        })
        .where(eq(driverAssignments.id, id));
      if (!deliveryStatus) return;

      // The driver is free again once the delivery is over
      if (deliveryStatus === 'delivered' || deliveryStatus === 'failed') {
        await tx.update(drivers).set({ status: 'available', updatedAt: now }).where(eq(drivers.id, assignment.driverId));
      }

      await tx.update(orders).set({ deliveryStatus, updatedAt: now }).where(eq(orders.id, assignment.orderId));
      if (deliveryStatus === 'delivered') {
        const [order] = await tx
          .select({ userId: orders.userId, status: orders.status })
          .from(orders)
          .where(eq(orders.id, assignment.orderId))
          .limit(1);
        if (order?.userId && order.status !== 'cancelled') await releaseOrderPoints(tx, order.userId, assignment.orderId);
      }

      await tx.insert(driverAssignmentHistory).values({
        id: randomUUID(),
        orderId: assignment.orderId,
        assignmentId: id,
        newDriverId: assignment.driverId,
        changeType: 'status_update',
        changeReason: `Status changed to ${deliveryStatus}`,
        changedBy: auth.admin.id,
        createdAt: now,
      });
    });

    return NextResponse.json({ message: 'Assignment updated successfully' });
  } catch (error) {
    return routeError('drivers/assignments', error, 'Failed to update assignment');
  }
}

export async function DELETE(req: NextRequest, { params }: Context) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const reason = asOptionalText(new URL(req.url).searchParams.get('reason'), 1000) || 'Assignment cancelled';

    await db.transaction(async (tx) => {
      const [assignment] = await tx.select().from(driverAssignments).where(eq(driverAssignments.id, id)).limit(1).for('update');
      if (!assignment) throw new InputError('Assignment not found', 404);
      if (assignment.deliveryStatus === 'delivered') throw new InputError('Cannot cancel delivered assignment');

      const now = new Date();
      await tx
        .update(driverAssignments)
        .set({ isActive: false, deliveryStatus: 'failed', failureReason: reason, failedAt: now, updatedAt: now })
        .where(eq(driverAssignments.id, id));
      await tx.update(drivers).set({ status: 'available', updatedAt: now }).where(eq(drivers.id, assignment.driverId));
      await tx
        .update(orders)
        .set({ assignedDriverId: null, deliveryStatus: 'pending', updatedAt: now })
        .where(eq(orders.id, assignment.orderId));
      await tx.insert(driverAssignmentHistory).values({
        id: randomUUID(),
        orderId: assignment.orderId,
        assignmentId: id,
        previousDriverId: assignment.driverId,
        changeType: 'unassigned',
        changeReason: reason,
        changedBy: auth.admin.id,
        createdAt: now,
      });
    });

    return NextResponse.json({ message: 'Assignment cancelled successfully' });
  } catch (error) {
    return routeError('drivers/assignments', error, 'Failed to cancel assignment');
  }
}
