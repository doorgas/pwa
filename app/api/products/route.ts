import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, readJsonObject, routeError } from '@/lib/api-utils';
import { readProduct, replaceAddons, replaceTags, saveVariants, uniqueProductSlug } from '@/lib/product-input';
import { products, categories, subcategories } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const allProducts = await db
      .select({
        product: products,
        category: {
          id: categories.id,
          name: categories.name
        },
        subcategory: {
          id: subcategories.id,
          name: subcategories.name
        }
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .leftJoin(subcategories, eq(products.subcategoryId, subcategories.id));
      
    return NextResponse.json(allProducts);
  } catch (error) {
    console.error('Error fetching products:', error);
    return NextResponse.json({ error: 'Failed to fetch products' }, { status: 500 });
  }
}

/** A new product gets new variants, whatever ids the form made up for them. */
const withoutIds = (variants: unknown) =>
  Array.isArray(variants) ? variants.map((variant) => ({ ...variant, id: undefined })) : variants;

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    const values = readProduct(body);
    const { productType = 'simple', stockManagementType = 'quantity' } = values;
    const name = values.name?.trim();

    // Validate required fields
    if (!name) throw new InputError('Name is required');

    // Price validation - required for quantity-based products (except group), weight-based products need pricePerUnit
    if (productType !== 'group') {
      if (stockManagementType === 'weight') {
        if (!values.pricePerUnit) throw new InputError('Price per unit is required for weight-based products');
      } else if (body.price === undefined || body.price === null) {
        throw new InputError('Price is required for quantity-based products');
      }
    }

    // For group products with zero price, ensure they have addons
    const hasAddons = Array.isArray(body.addons) && body.addons.length > 0;
    if (productType === 'group' && !Number(values.price) && !hasAddons) {
      throw new InputError('Group products with zero price must have at least one addon');
    }

    const newProduct = {
      ...values,
      id: uuidv4(),
      name,
      slug: await uniqueProductSlug(name),
      price: values.price || '0',
      productType,
      stockManagementType,
    };

    await db.transaction(async (tx) => {
      await tx.insert(products).values(newProduct);
      if (productType === 'variable') await saveVariants(tx, newProduct.id, withoutIds(body.variants), newProduct.price);
      if (hasAddons) await replaceAddons(tx, newProduct.id, body.addons);
      if (body.selectedTags) await replaceTags(tx, newProduct.id, body.selectedTags);
    });

    return NextResponse.json(newProduct, { status: 201 });
  } catch (error) {
    return routeError('products', error, 'Failed to create product', 'This SKU is already in use');
  }
} 