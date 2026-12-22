import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { productInventory, products, productVariants, categories } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    // Fetch all products with their categories
    const allProducts = await db
      .select({
        product: products,
        category: categories,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id));

    // Fetch all product variants
    const allVariants = await db
      .select({
        variant: productVariants,
      })
      .from(productVariants);

    // Fetch all inventory data
    const allInventory = await db
      .select({
        inventory: productInventory,
      })
      .from(productInventory);

    // Index both lists once instead of searching them for every product
    const variantsByProduct = new Map<string, typeof allVariants>();
    for (const row of allVariants) {
      const list = variantsByProduct.get(row.variant.productId);
      if (list) list.push(row);
      else variantsByProduct.set(row.variant.productId, [row]);
    }
    const inventoryByVariant = new Map<string, (typeof allInventory)[number]>();
    const inventoryByProduct = new Map<string, (typeof allInventory)[number]>();
    for (const row of allInventory) {
      const { productId, variantId } = row.inventory;
      if (variantId) {
        if (!inventoryByVariant.has(variantId)) inventoryByVariant.set(variantId, row);
      } else if (productId && !inventoryByProduct.has(productId)) {
        inventoryByProduct.set(productId, row);
      }
    }

    // Process and combine the data
    const inventoryListing = allProducts.map((productItem) => {
      const product = productItem.product;
      const category = productItem.category;
      
      if (product.productType === 'variable') {
        // Get variants for this product
        const productVariants = variantsByProduct.get(product.id) ?? [];
        
        const variants = productVariants.map((variantItem) => {
          const variant = variantItem.variant;
          const variantInventory = inventoryByVariant.get(variant.id);
          
          const currentStock = variantInventory?.inventory.quantity || 0;
          const reservedStock = variantInventory?.inventory.reservedQuantity || 0;
          const availableStock = variantInventory?.inventory.availableQuantity || currentStock - reservedStock;
          
          return {
            variantId: variant.id,
            variantTitle: variant.title,
            variantSku: variant.sku || '',
            currentStock,
            reservedStock,
            availableStock,
            reorderPoint: variantInventory?.inventory.reorderPoint || 0,
            lastRestocked: variantInventory?.inventory.lastRestockDate || null,
            isActive: variant.isActive,
          };
        });

        return {
          productId: product.id,
          productName: product.name,
          productSku: product.sku || '',
          productType: product.productType || 'simple',
          categoryName: category?.name || 'Uncategorized',
          isActive: product.isActive,
          variants,
        };
      } else {
        // Simple product
        const productInventory = inventoryByProduct.get(product.id);

        const currentStock = productInventory?.inventory.quantity || 0;
        const reservedStock = productInventory?.inventory.reservedQuantity || 0;
        const availableStock = productInventory?.inventory.availableQuantity || currentStock - reservedStock;

        return {
          productId: product.id,
          productName: product.name,
          productSku: product.sku || '',
          productType: product.productType || 'simple',
          categoryName: category?.name || 'Uncategorized',
          isActive: product.isActive,
          simpleStock: {
            currentStock,
            reservedStock,
            availableStock,
            reorderPoint: productInventory?.inventory.reorderPoint || 0,
            lastRestocked: productInventory?.inventory.lastRestockDate || null,
          },
        };
      }
    });

    return NextResponse.json(inventoryListing);
  } catch (error) {
    console.error('Error fetching inventory listing:', error);
    return NextResponse.json({ error: 'Failed to fetch inventory listing' }, { status: 500 });
  }
} 