import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { productVariants } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    
    const variant = await db.query.productVariants.findFirst({
      where: eq(productVariants.id, id),
    });

    if (!variant) {
      return NextResponse.json({ error: 'Variant not found' }, { status: 404 });
    }

    return NextResponse.json(variant);
  } catch (error) {
    console.error('Error fetching variant:', error);
    return NextResponse.json({ error: 'Failed to fetch variant' }, { status: 500 });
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
    const updateData = pickColumns(productVariants, await readJsonObject(req), [
      'title', 'sku', 'price', 'comparePrice', 'costPrice', 'weight', 'image', 'position', 'inventoryQuantity',
      'inventoryManagement', 'allowBackorder', 'variantOptions', 'isActive', 'outOfStock',
    ]);
    if (updateData.sku === '') updateData.sku = null; // the SKU column is unique

    // Update the variant
    await db
      .update(productVariants)
      .set({ ...updateData, updatedAt: new Date() })
      .where(eq(productVariants.id, id));

    // Fetch and return the updated variant
    const updatedVariant = await db.query.productVariants.findFirst({
      where: eq(productVariants.id, id),
    });

    if (!updatedVariant) {
      return NextResponse.json({ error: 'Variant not found' }, { status: 404 });
    }

    return NextResponse.json(updatedVariant);
  } catch (error) {
    return routeError('product-variants', error, 'Failed to update variant', 'This SKU is already in use');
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
    
    await db
      .delete(productVariants)
      .where(eq(productVariants.id, id));

    return NextResponse.json({ message: 'Variant deleted successfully' });
  } catch (error) {
    console.error('Error deleting variant:', error);
    return NextResponse.json({ error: 'Failed to delete variant' }, { status: 500 });
  }
} 