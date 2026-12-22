import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asNumber, asOptionalText, readJsonObject, routeError } from '@/lib/api-utils';
import { productInventory, stockMovements } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const body = await readJsonObject(req);
    const restockRecord = (body.restockRecord ?? {}) as Record<string, unknown>;
    // The form also sends the new total, but that is based on what the page showed when it was
    // opened. Adding the delivered amount to the current stock keeps sales made in the meantime.
    const added = asNumber(restockRecord.quantity, 1, 1_000_000_000);
    if (added === null || !Number.isInteger(added)) throw new InputError('Please enter a valid restock quantity');
    const costPrice = asNumber(restockRecord.cost || 0, 0, 99_999_999);
    if (costPrice === null) throw new InputError('Invalid cost');
    const supplier = asOptionalText(body.supplier, 255) || null;
    const location = asOptionalText(body.location, 255) || null;

    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(productInventory).where(eq(productInventory.id, id)).limit(1).for('update');
      if (!current) throw new InputError('Inventory record not found', 404);

      const now = new Date();
      const quantity = current.quantity + added;
      await tx
        .update(productInventory)
        .set({
          quantity,
          availableQuantity: quantity - (current.reservedQuantity || 0),
          lastRestockDate: now,
          supplier,
          location,
          updatedAt: now,
        })
        .where(eq(productInventory.id, id));
      await tx.insert(stockMovements).values({
        id: randomUUID(),
        inventoryId: id,
        productId: current.productId!,
        variantId: current.variantId,
        movementType: 'in',
        quantity: added,
        previousQuantity: current.quantity,
        newQuantity: quantity,
        reason: asOptionalText(restockRecord.reason, 255) || 'Restock',
        location,
        supplier,
        costPrice: costPrice ? costPrice.toFixed(2) : null,
        notes: asOptionalText(restockRecord.notes, 5000) || null,
        processedBy: auth.admin.id,
        createdAt: now,
      });
    });

    // Get the updated inventory record
    const updatedInventory = await db.query.productInventory.findFirst({
      where: eq(productInventory.id, id),
    });

    if (!updatedInventory) {
      return NextResponse.json({ error: 'Inventory record not found' }, { status: 404 });
    }

    return NextResponse.json({
      inventory: updatedInventory,
      restockRecord: restockRecord,
      message: 'Inventory restocked successfully'
    });
  } catch (error) {
    return routeError('inventory/restock', error, 'Failed to restock inventory');
  }
} 