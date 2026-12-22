import { inArray, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { orders } from '@/lib/schema';

const EMPTY = { totalAssignments: 0, activeAssignments: 0, completedDeliveries: 0, failedDeliveries: 0 };

/** Delivery figures of several drivers in one grouped query. */
export async function getDriverStats(driverIds: string[]) {
  const countWhere = (condition: ReturnType<typeof sql>) =>
    sql<number>`SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END)`.mapWith(Number);
  const rows = driverIds.length
    ? await db
        .select({
          driverId: orders.assignedDriverId,
          totalAssignments: sql<number>`COUNT(*)`.mapWith(Number),
          activeAssignments: countWhere(sql`${orders.deliveryStatus} IN ('assigned', 'picked_up', 'out_for_delivery')`),
          completedDeliveries: countWhere(sql`${orders.deliveryStatus} = 'delivered'`),
          failedDeliveries: countWhere(sql`${orders.deliveryStatus} = 'failed'`),
        })
        .from(orders)
        .where(inArray(orders.assignedDriverId, driverIds))
        .groupBy(orders.assignedDriverId)
    : [];
  const byDriver = new Map(rows.map(({ driverId, ...stats }) => [driverId, stats]));

  return (driverId: string) => {
    const stats = byDriver.get(driverId) ?? EMPTY;
    return {
      ...stats,
      directOrderAssignments: 0, // all assignments are in the orders table now
      successRate: stats.totalAssignments > 0 ? Math.round((stats.completedDeliveries / stats.totalAssignments) * 100) : 0,
    };
  };
}
