import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { productAddons, addons, products } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const productId = searchParams.get('productId');
    
    // Build query with optional filtering
    const baseQuery = db
      .select({
        productAddon: productAddons,
        addon: addons,
        product: {
          id: products.id,
          name: products.name,
          productType: products.productType
        }
      })
      .from(productAddons)
      .leftJoin(addons, eq(productAddons.addonId, addons.id))
      .leftJoin(products, eq(productAddons.productId, products.id));
    
    // Apply filter if productId is provided
    const allProductAddons = productId 
      ? await baseQuery.where(eq(productAddons.productId, productId))
      : await baseQuery;
      
    return NextResponse.json(allProductAddons);
  } catch (error) {
    console.error('Error fetching product addons:', error);
    return NextResponse.json({ error: 'Failed to fetch product addons' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    pickColumns(productAddons, body, ['productId', 'addonId', 'price', 'isRequired', 'sortOrder', 'isActive']); // refuses values of the wrong type or length
    if (Number(body.price) < 0) throw new InputError('The price cannot be negative');
    const { 
      productId, 
      addonId, 
      price, 
      isRequired, 
      sortOrder, 
      isActive 
    } = body as Record<string, any>;
    
    // Validate required fields
    if (!productId || !addonId || price === undefined || price === null) {
      return NextResponse.json({ error: 'ProductId, addonId, and price are required' }, { status: 400 });
    }
    
    const newProductAddon = {
      id: uuidv4(),
      productId,
      addonId,
      price: price.toString(),
      isRequired: isRequired || false,
      sortOrder: sortOrder || 0,
      isActive: isActive !== undefined ? isActive : true,
    };
    
    await db.insert(productAddons).values(newProductAddon);
    
    return NextResponse.json(newProductAddon, { status: 201 });
  } catch (error) {
    return routeError('product-addons', error, 'Failed to create product addon');
  }
} 