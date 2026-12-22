import { eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { drivers, orderItems, user } from '@/lib/schema';
import { chunk, parseJsonColumn } from '@/lib/api-utils';

export type OrderItemRow = Omit<typeof orderItems.$inferSelect, 'addons'> & { addons: unknown };

/** The items of many orders in one go (instead of one query per order), grouped by order id. */
export async function getItemsByOrder(orderIds: string[]): Promise<Map<string, OrderItemRow[]>> {
  const byOrder = new Map<string, OrderItemRow[]>();
  for (const ids of chunk(orderIds)) {
    const rows = await db.select().from(orderItems).where(inArray(orderItems.orderId, ids));
    for (const row of rows) {
      const item = { ...row, addons: parseJsonColumn(row.addons) };
      const list = byOrder.get(row.orderId);
      if (list) list.push(item);
      else byOrder.set(row.orderId, [item]);
    }
  }
  return byOrder;
}

/** Name, phone and vehicle of the given drivers, by driver id. */
export async function getDriverSummaries(driverIds: string[]) {
  const unique = [...new Set(driverIds)];
  if (unique.length === 0) return new Map<string, never>();
  const rows = await db
    .select({
      id: drivers.id,
      user: { name: user.name, phone: user.phone },
      driver: {
        licenseNumber: drivers.licenseNumber,
        vehicleType: drivers.vehicleType,
        vehiclePlateNumber: drivers.vehiclePlateNumber,
        status: drivers.status,
      },
    })
    .from(drivers)
    .innerJoin(user, eq(drivers.userId, user.id))
    .where(inArray(drivers.id, unique));
  return new Map(rows.map((row) => [row.id, row]));
}
