import { and, eq, inArray, isNull } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { db } from '@/lib/db';
import { productInventory, products, stockMovements } from '@/lib/schema';
import { InputError } from '@/lib/api-utils';
import { isWeightBasedProduct } from '@/utils/weightUtils';

/** An open transaction. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface StockLine {
  productId: string;
  variantId?: string | null;
  productName?: string | null;
  variantTitle?: string | null;
  quantity: number | null;
  weightQuantity?: string | number | null;
}

/**
 * Take the lines of an order out of stock, or put them back.
 *
 * Must run inside a transaction: every inventory row is locked before it is
 * read, so two orders placed at the same moment cannot both sell the last item.
 * Taking stock out fails (and rolls the caller back) when there is not enough;
 * putting it back skips products that no longer have an inventory record.
 */
export async function moveStock(
  tx: Tx,
  lines: StockLine[],
  direction: 'out' | 'in',
  info: { reason: string; reference: string; notes: string; adminId: string }
) {
  if (lines.length === 0) return;
  const now = new Date();
  const productRows = await tx
    .select({ id: products.id, stockManagementType: products.stockManagementType })
    .from(products)
    .where(inArray(products.id, [...new Set(lines.map((line) => line.productId))]));
  const types = new Map(productRows.map((row) => [row.id, row.stockManagementType || 'quantity']));

  // Always lock in the same order, otherwise two orders could wait for each other.
  const key = (line: StockLine) => `${line.productId}|${line.variantId ?? ''}`;
  const sorted = [...lines].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

  for (const line of sorted) {
    const label = `${line.productName || 'product'}${line.variantTitle ? ` (${line.variantTitle})` : ''}`;
    const type = types.get(line.productId);
    if (!type) {
      if (direction === 'in') continue;
      throw new InputError(`Product not found for ${label}`);
    }

    const [inventory] = await tx
      .select()
      .from(productInventory)
      .where(
        and(
          eq(productInventory.productId, line.productId),
          line.variantId ? eq(productInventory.variantId, line.variantId) : isNull(productInventory.variantId)
        )
      )
      .limit(1)
      .for('update');
    if (!inventory) {
      if (direction === 'in') continue;
      throw new InputError(
        `No inventory record found for ${label}. Please create an inventory record first or disable stock management.`
      );
    }

    const sign = direction === 'in' ? 1 : -1;
    const base = {
      id: randomUUID(),
      inventoryId: inventory.id,
      productId: line.productId,
      variantId: line.variantId || null,
      movementType: direction,
      reason: info.reason,
      reference: info.reference,
      notes: info.notes,
      processedBy: info.adminId,
      createdAt: now,
    };

    if (isWeightBasedProduct(type)) {
      const amount = Number(line.weightQuantity) || 0;
      const total = Number(inventory.weightQuantity) || 0;
      const reserved = Number(inventory.reservedWeight) || 0;
      const available = total - reserved;
      if (direction === 'out' && (total <= 0 || available < amount)) {
        throw new InputError(`Insufficient stock for ${label}. Available: ${available}g, Requested: ${amount}g`);
      }
      const next = total + sign * amount;
      await tx
        .update(productInventory)
        .set({ weightQuantity: next.toFixed(2), availableWeight: (next - reserved).toFixed(2), updatedAt: now })
        .where(eq(productInventory.id, inventory.id));
      await tx.insert(stockMovements).values({
        ...base,
        quantity: 0,
        previousQuantity: inventory.quantity,
        newQuantity: inventory.quantity,
        weightQuantity: amount.toFixed(2),
        previousWeightQuantity: total.toFixed(2),
        newWeightQuantity: next.toFixed(2),
      });
    } else {
      const amount = line.quantity || 0;
      const reserved = inventory.reservedQuantity || 0;
      const available = inventory.quantity - reserved;
      if (direction === 'out' && (inventory.quantity <= 0 || available < amount)) {
        throw new InputError(`Insufficient stock for ${label}. Available: ${available}, Requested: ${amount}`);
      }
      const next = inventory.quantity + sign * amount;
      await tx
        .update(productInventory)
        .set({ quantity: next, availableQuantity: next - reserved, updatedAt: now })
        .where(eq(productInventory.id, inventory.id));
      await tx.insert(stockMovements).values({
        ...base,
        quantity: amount,
        previousQuantity: inventory.quantity,
        newQuantity: next,
      });
    }
  }
}
