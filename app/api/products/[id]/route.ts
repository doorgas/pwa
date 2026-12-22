import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, readJsonObject, routeError } from '@/lib/api-utils';
import { readProduct, replaceAddons, replaceTags, saveVariantChanges, saveVariants, uniqueProductSlug } from '@/lib/product-input';
import { products, productVariants } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const product = await db.query.products.findFirst({
      where: eq(products.id, id),
    });

    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    return NextResponse.json(product);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to get product' }, { status: 500 });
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
    const values = readProduct(body);
    if (values.name !== undefined) {
      values.name = values.name.trim();
      if (!values.name) throw new InputError('Name is required');
      values.slug = await uniqueProductSlug(values.name, id);
    }

    await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ price: products.price })
        .from(products)
        .where(eq(products.id, id))
        .limit(1)
        .for('update');
      if (!current) throw new InputError('Product not found', 404);

      await tx
        .update(products)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(products.id, id));

      if (values.productType === 'variable' && body.variants) {
        await saveVariants(tx, id, body.variants, values.price ?? current.price);
      } else if (values.productType === 'simple') {
        // If changed from variable to simple, delete all variants
        await tx.delete(productVariants).where(eq(productVariants.productId, id));
      }
      // Individual variant changes (from the edit form)
      if (body.variantChanges) await saveVariantChanges(tx, id, body.variantChanges);
      if (body.addons !== undefined) await replaceAddons(tx, id, body.addons);
      if (body.selectedTags !== undefined) await replaceTags(tx, id, body.selectedTags);
    });

    const updatedProduct = await db.query.products.findFirst({
      where: eq(products.id, id),
    });

    if (!updatedProduct) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    return NextResponse.json(updatedProduct);
  } catch (error) {
    return routeError('products', error, 'Failed to update product', 'This SKU is already in use');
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
      .delete(products)
      .where(eq(products.id, id));

    return NextResponse.json({ message: 'Product deleted successfully' });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to delete product' }, { status: 500 });
  }
} 