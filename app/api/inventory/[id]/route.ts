import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asNumber, readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { productInventory, products, productVariants } from '@/lib/schema';
import { eq } from 'drizzle-orm';
import { convertToGrams, isWeightBasedProduct } from '@/utils/weightUtils';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    
    const inventoryRecord = await db
      .select({
        inventory: productInventory,
        product: {
          id: products.id,
          name: products.name,
          stockManagementType: products.stockManagementType,
          pricePerUnit: products.pricePerUnit,
          baseWeightUnit: products.baseWeightUnit
        },
        variant: {
          id: productVariants.id,
          title: productVariants.title
        }
      })
      .from(productInventory)
      .leftJoin(products, eq(productInventory.productId, products.id))
      .leftJoin(productVariants, eq(productInventory.variantId, productVariants.id))
      .where(eq(productInventory.id, id))
      .limit(1);

    if (inventoryRecord.length === 0) {
      return NextResponse.json({ error: 'Inventory record not found' }, { status: 404 });
    }

    return NextResponse.json(inventoryRecord[0]);
  } catch (error) {
    console.error('Error fetching inventory record:', error);
    return NextResponse.json({ error: 'Failed to fetch inventory record' }, { status: 500 });
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const body = await readJsonObject(req);

    // Get current record and product info
    const currentRecord = await db
      .select({
        inventory: productInventory,
        product: {
          stockManagementType: products.stockManagementType
        }
      })
      .from(productInventory)
      .leftJoin(products, eq(productInventory.productId, products.id))
      .where(eq(productInventory.id, id))
      .limit(1);

    if (currentRecord.length === 0) {
      return NextResponse.json({ error: 'Inventory record not found' }, { status: 404 });
    }

    const current = currentRecord[0];
    const stockManagementType = current.product?.stockManagementType || 'quantity';

    if (isWeightBasedProduct(stockManagementType)) {
      // Amounts may be entered in another unit; stock is stored in grams.
      const toGrams = (amount: unknown, unit: unknown) => {
        const value = asNumber(amount, 0, 1e9);
        if (value === null || (unit !== 'grams' && unit !== 'kg')) throw new InputError('Invalid weight');
        return convertToGrams(value, unit);
      };
      if (body.weightQuantityInput && body.weightUnit) {
        body.weightQuantity = toGrams(body.weightQuantityInput, body.weightUnit);
      }
      if (body.reservedWeightInput && body.reservedWeightUnit) {
        body.reservedWeight = toGrams(body.reservedWeightInput, body.reservedWeightUnit);
      }
    }

    const updateData = pickColumns(productInventory, body, [
      'quantity', 'reservedQuantity', 'reorderPoint', 'reorderQuantity', 'weightQuantity', 'reservedWeight',
      'reorderWeightPoint', 'reorderWeightQuantity', 'location', 'supplier', 'lastRestockDate',
    ]);

    // What is available always follows from the total and the reserved amount.
    const quantity = updateData.quantity ?? current.inventory.quantity;
    const reservedQuantity = updateData.reservedQuantity ?? current.inventory.reservedQuantity ?? 0;
    const weight = Number(updateData.weightQuantity ?? current.inventory.weightQuantity ?? 0);
    const reservedWeight = Number(updateData.reservedWeight ?? current.inventory.reservedWeight ?? 0);
    if (Math.min(quantity, reservedQuantity, weight, reservedWeight) < 0) {
      throw new InputError('Quantities cannot be negative');
    }

    // Update the inventory record
    await db
      .update(productInventory)
      .set({
        ...updateData,
        availableQuantity: quantity - reservedQuantity,
        availableWeight: (weight - reservedWeight).toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(productInventory.id, id));

    // Fetch and return the updated record
    const updatedRecord = await db
      .select({
        inventory: productInventory,
        product: {
          id: products.id,
          name: products.name,
          stockManagementType: products.stockManagementType,
          pricePerUnit: products.pricePerUnit,
          baseWeightUnit: products.baseWeightUnit
        },
        variant: {
          id: productVariants.id,
          title: productVariants.title
        }
      })
      .from(productInventory)
      .leftJoin(products, eq(productInventory.productId, products.id))
      .leftJoin(productVariants, eq(productInventory.variantId, productVariants.id))
      .where(eq(productInventory.id, id))
      .limit(1);

    return NextResponse.json(updatedRecord[0]);
  } catch (error) {
    return routeError('inventory', error, 'Failed to update inventory record');
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    
    // Check if the inventory record exists
    const existingRecord = await db
      .select()
      .from(productInventory)
      .where(eq(productInventory.id, id))
      .limit(1);

    if (existingRecord.length === 0) {
      return NextResponse.json({ error: 'Inventory record not found' }, { status: 404 });
    }

    // Delete the inventory record
    await db
      .delete(productInventory)
      .where(eq(productInventory.id, id));

    return NextResponse.json({ message: 'Inventory record deleted successfully' });
  } catch (error) {
    console.error('Error deleting inventory record:', error);
    return NextResponse.json({ error: 'Failed to delete inventory record' }, { status: 500 });
  }
} 