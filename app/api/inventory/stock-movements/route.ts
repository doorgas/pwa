import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import {
  InputError,
  asEnum,
  asId,
  asNumber,
  asOptionalText,
  asString,
  readJsonObject,
  routeError,
} from '@/lib/api-utils';
import { productInventory, products, productVariants, stockMovements } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { eq, and, isNull, desc, inArray } from 'drizzle-orm';
import { convertToGrams, isWeightBasedProduct } from '@/utils/weightUtils';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    // Fetch stock movements with product and variant information
    const movements = await db
      .select({
        movement: stockMovements,
        product: {
          id: products.id,
          name: products.name,
          stockManagementType: products.stockManagementType,
          baseWeightUnit: products.baseWeightUnit
        },
        variant: productVariants,
      })
      .from(stockMovements)
      .leftJoin(products, eq(stockMovements.productId, products.id))
      .leftJoin(productVariants, eq(stockMovements.variantId, productVariants.id))
      .orderBy(desc(stockMovements.createdAt))
      .limit(1000); // Limit to prevent too much data

    const formattedMovements = movements.map(({ movement, product, variant }) => ({
      id: movement.id,
      productName: product?.name || 'Unknown Product',
      variantTitle: variant?.title || null,
      movementType: movement.movementType,
      // Include both quantity and weight fields
      quantity: movement.quantity,
      previousQuantity: movement.previousQuantity,
      newQuantity: movement.newQuantity,
      weightQuantity: movement.weightQuantity,
      previousWeightQuantity: movement.previousWeightQuantity,
      newWeightQuantity: movement.newWeightQuantity,
      stockManagementType: product?.stockManagementType || 'quantity',
      baseWeightUnit: product?.baseWeightUnit || 'grams',
      reason: movement.reason,
      location: movement.location,
      reference: movement.reference,
      notes: movement.notes,
      costPrice: movement.costPrice,
      supplier: movement.supplier,
      processedBy: movement.processedBy,
      createdAt: movement.createdAt?.toISOString() || new Date().toISOString(),
    }));
    
    return NextResponse.json(formattedMovements);
  } catch (error) {
    console.error('Error fetching stock movements:', error);
    return NextResponse.json({ error: 'Failed to fetch stock movements' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    const productId = asId(body.productId);
    const variantId = asId(body.variantId);
    const movementType = asEnum(body.movementType, ['in', 'out', 'adjustment']);
    const reason = asString(body.reason);
    if (!productId || !movementType || !reason) {
      throw new InputError('ProductId, movementType, and reason are required');
    }
    const location = asOptionalText(body.location, 255) || null;
    const reference = asOptionalText(body.reference, 255) || null;
    const notes = asOptionalText(body.notes, 5000) || null;
    const supplier = asOptionalText(body.supplier, 255) || null;
    const costPrice = asNumber(body.costPrice || 0, 0, 99_999_999);
    if (costPrice === null) throw new InputError('Invalid cost price');

    // Get product to determine stock management type
    const [product] = await db
      .select({ stockManagementType: products.stockManagementType })
      .from(products)
      .where(eq(products.id, productId))
      .limit(1);
    if (!product) throw new InputError('Product not found', 404);
    const isWeightBased = isWeightBasedProduct(product.stockManagementType || 'quantity');

    // One amount: grams for products sold by weight, pieces for all others
    let amount: number;
    if (isWeightBased) {
      const unit = asEnum(body.weightUnit, ['grams', 'kg']);
      const weight = asNumber(body.weightQuantity, 0, 1e9);
      if (!unit || !weight) throw new InputError('Weight quantity and unit are required for weight-based products');
      amount = convertToGrams(weight, unit);
    } else {
      const quantity = asNumber(body.quantity, 1, 1_000_000_000);
      if (quantity === null || !Number.isInteger(quantity)) {
        throw new InputError('Quantity is required for quantity-based products');
      }
      amount = quantity;
    }

    const now = new Date();
    const movement = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(productInventory)
        .where(
          and(
            eq(productInventory.productId, productId),
            variantId ? eq(productInventory.variantId, variantId) : isNull(productInventory.variantId)
          )
        )
        .limit(1)
        .for('update');
      if (!current && movementType === 'out') throw new InputError('Cannot remove stock from non-existent inventory');

      const previous = isWeightBased ? Number(current?.weightQuantity) || 0 : current?.quantity || 0;
      // For adjustments, the amount is the new total
      const next =
        movementType === 'in' ? previous + amount : movementType === 'out' ? previous - amount : amount;
      if (next < 0) throw new InputError('Insufficient stock for this movement');

      const stock = isWeightBased
        ? {
            weightQuantity: next.toFixed(2),
            availableWeight: (next - (Number(current?.reservedWeight) || 0)).toFixed(2),
          }
        : { quantity: next, availableQuantity: next - (current?.reservedQuantity || 0) };
      const restocked = movementType === 'in' ? { lastRestockDate: now, ...(supplier ? { supplier } : {}) } : {};

      const inventoryId = current?.id ?? uuidv4();
      if (current) {
        await tx
          .update(productInventory)
          .set({ ...stock, ...restocked, updatedAt: now })
          .where(eq(productInventory.id, inventoryId));
      } else {
        await tx.insert(productInventory).values({
          id: inventoryId,
          productId,
          variantId,
          quantity: 0,
          reservedQuantity: 0,
          availableQuantity: 0,
          reorderPoint: 0,
          reorderQuantity: 0,
          weightQuantity: '0.00',
          reservedWeight: '0.00',
          availableWeight: '0.00',
          reorderWeightPoint: '0.00',
          reorderWeightQuantity: '0.00',
          location,
          supplier,
          ...stock,
          ...restocked,
        });
      }

      const record = {
        id: uuidv4(),
        inventoryId,
        productId,
        variantId,
        movementType,
        quantity: isWeightBased ? 0 : amount,
        previousQuantity: isWeightBased ? current?.quantity || 0 : previous,
        newQuantity: isWeightBased ? current?.quantity || 0 : next,
        weightQuantity: (isWeightBased ? amount : 0).toFixed(2),
        previousWeightQuantity: (isWeightBased ? previous : 0).toFixed(2),
        newWeightQuantity: (isWeightBased ? next : 0).toFixed(2),
        reason,
        location,
        reference,
        notes,
        costPrice: costPrice ? costPrice.toFixed(2) : null,
        supplier,
        processedBy: auth.admin.id,
        createdAt: now,
      };
      await tx.insert(stockMovements).values(record);
      return record;
    });

    return NextResponse.json({ ...movement, stockManagementType: product.stockManagementType }, { status: 201 });
  } catch (error) {
    return routeError('inventory/stock-movements', error, 'Failed to create stock movement');
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { ids } = (await req.json().catch(() => ({}))) as { ids?: string[] };
    
    if (!ids || !Array.isArray(ids) || ids.length === 0 || ids.length > 5000 || !ids.every((id) => typeof id === 'string')) {
      return NextResponse.json({ error: 'Array of stock movement IDs is required' }, { status: 400 });
    }
    
    // Note: Deleting stock movements is generally not recommended in production
    // as it breaks the audit trail. Consider adding a "deleted" flag instead.
    // However, for admin purposes, we'll allow it with a warning.
    
    // Delete all stock movements with the provided IDs
    await db
      .delete(stockMovements)
      .where(inArray(stockMovements.id, ids));
    
    return NextResponse.json({ 
      message: `Successfully deleted ${ids.length} stock movement(s)`,
      deletedCount: ids.length,
      warning: 'Deleting stock movements removes audit trail history. Use with caution.'
    });
  } catch (error) {
    console.error('Error deleting stock movements:', error);
    return NextResponse.json({ error: 'Failed to delete stock movements' }, { status: 500 });
  }
} 