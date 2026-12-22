import { randomUUID } from 'crypto';
import { and, eq, like, ne, or } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { db } from '@/lib/db';
import { InputError, asId, asNumber, asOptionalText, asString } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { productAddons, productTags, productVariants, products, tags } from '@/lib/schema';
import type { Tx } from '@/lib/stock';
import { generateSlug } from '@/utils/priceUtils';

/** The product columns a form may set. Everything else (id, slug, timestamps) is up to the server. */
export const PRODUCT_FIELDS = [
  'name', 'description', 'shortDescription', 'sku', 'price', 'comparePrice', 'costPrice', 'images', 'banner',
  'categoryId', 'subcategoryId', 'tags', 'weight', 'dimensions', 'isFeatured', 'isActive', 'isDigital',
  'requiresShipping', 'taxable', 'outOfStock', 'metaTitle', 'metaDescription', 'productType', 'variationAttributes',
  'stockManagementType', 'pricePerUnit', 'baseWeightUnit', 'thc', 'cbd', 'difficulty', 'floweringTime', 'yieldAmount',
] as const;

const VARIANT_FIELDS = [
  'title', 'sku', 'price', 'comparePrice', 'costPrice', 'weight', 'image', 'position', 'inventoryQuantity',
  'inventoryManagement', 'allowBackorder', 'isActive', 'outOfStock',
] as const;

const JSON_FIELDS = ['images', 'tags', 'dimensions', 'variationAttributes'] as const;

type ProductValues = Partial<typeof products.$inferInsert>;

const asRecord = (value: unknown) =>
  (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {}) as Record<string, unknown>;

export function readProduct(body: Record<string, unknown>): ProductValues {
  const values: ProductValues = pickColumns(products, body, PRODUCT_FIELDS);
  // Empty text would clash with other products (unique SKU) or point to nothing (category).
  for (const field of ['sku', 'categoryId', 'subcategoryId', 'banner'] as const) {
    if (values[field] === '') values[field] = null;
  }
  // These columns hold JSON text, the format every reader expects.
  for (const field of JSON_FIELDS) {
    if (values[field] && typeof values[field] !== 'string') values[field] = JSON.stringify(values[field]);
  }
  return values;
}

/** A slug for this name that no other product uses, found with one query. */
export async function uniqueProductSlug(name: string, exceptId = ''): Promise<string> {
  const base = generateSlug(name).slice(0, 240) || 'product';
  const rows = await db
    .select({ slug: products.slug })
    .from(products)
    .where(and(or(eq(products.slug, base), like(products.slug, `${base}-%`)), ne(products.id, exceptId)));
  const taken = new Set(rows.map((row) => row.slug));
  let slug = base;
  for (let suffix = 2; taken.has(slug); suffix++) slug = `${base}-${suffix}`;
  return slug;
}

function readList(value: unknown, label: string): Record<string, unknown>[] {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000) throw new InputError(`Invalid ${label}`);
  return value.map(asRecord);
}

/** Create or update the variants of a product. An id only matches a variant of this product. */
export async function saveVariants(tx: Tx, productId: string, input: unknown, fallbackPrice: string) {
  for (const raw of readList(input, 'variants')) {
    const title = asString(raw.title);
    if (!title) throw new InputError('Every variant needs a title');
    const id = asId(raw.id);
    const values = {
      title,
      price: String(asNumber(raw.price, 0, 99_999_999) || fallbackPrice),
      sku: asOptionalText(raw.sku, 100) || null,
      comparePrice: null,
      costPrice: null,
      weight: null,
      image: asOptionalText(raw.image, 500) || null,
      inventoryQuantity: 0,
      inventoryManagement: true,
      allowBackorder: false,
      isActive: true,
      position: 0,
      // On an update, only change this when it was sent
      ...(id ? {} : { outOfStock: false }),
      ...pickColumns(
        productVariants,
        Object.fromEntries(Object.entries(raw).filter(([, value]) => value || value === false || value === 0)),
        ['comparePrice', 'costPrice', 'weight', 'inventoryQuantity', 'isActive', 'outOfStock']
      ),
      variantOptions: raw.attributes ? JSON.stringify(raw.attributes) : null,
    };
    if (id) {
      await tx
        .update(productVariants)
        .set({ ...values, updatedAt: new Date() })
        .where(and(eq(productVariants.id, id), eq(productVariants.productId, productId)));
    } else {
      await tx.insert(productVariants).values({ id: randomUUID(), productId, ...values });
    }
  }
}

/** Apply `{ variantId: { field: value } }` to variants of this product. */
export async function saveVariantChanges(tx: Tx, productId: string, input: unknown) {
  for (const [variantId, raw] of Object.entries(asRecord(input)).slice(0, 1000)) {
    const changes = pickColumns(productVariants, asRecord(raw), VARIANT_FIELDS);
    if (changes.sku === '') changes.sku = null;
    if (Object.keys(changes).length === 0) continue;
    await tx
      .update(productVariants)
      .set({ ...changes, updatedAt: new Date() })
      .where(and(eq(productVariants.id, variantId), eq(productVariants.productId, productId)));
  }
}

export async function replaceAddons(tx: Tx, productId: string, input: unknown) {
  const rows = readList(input, 'addons').map((addon) => {
    const addonId = asId(addon.addonId);
    if (!addonId) throw new InputError('Invalid addon');
    return {
      id: randomUUID(),
      productId,
      addonId,
      price: String(asNumber(addon.price, 0, 99_999_999) ?? 0),
      isRequired: addon.isRequired === true,
      sortOrder: asNumber(addon.sortOrder, 0, 1_000_000) ?? 0,
      isActive: addon.isActive !== false,
    };
  });
  await tx.delete(productAddons).where(eq(productAddons.productId, productId));
  if (rows.length > 0) await tx.insert(productAddons).values(rows);
}

export async function replaceTags(tx: Tx, productId: string, input: unknown) {
  const assignments: (typeof productTags.$inferInsert)[] = [];
  for (const [index, selected] of readList(input, 'tags').entries()) {
    const customValue = asString(selected.customValue);
    let tagId = asString(selected.tagId);
    if (!tagId) throw new InputError('Invalid tag');

    // A value typed in by the admin has a temporary id until the tag exists
    if (customValue && tagId.startsWith('custom_')) {
      const groupId = asId(selected.groupId);
      if (!groupId) throw new InputError('Invalid tag group');
      const [existing] = await tx
        .select({ id: tags.id })
        .from(tags)
        .where(and(eq(tags.groupId, groupId), eq(tags.name, customValue)))
        .limit(1);
      if (existing) {
        tagId = existing.id;
      } else {
        tagId = nanoid();
        await tx.insert(tags).values({
          id: tagId,
          name: customValue,
          slug: customValue.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
          groupId,
          isCustom: true,
          customValue,
          isActive: true,
          sortOrder: 0,
        });
      }
    }
    assignments.push({ id: nanoid(), productId, tagId, customValue, sortOrder: index });
  }
  await tx.delete(productTags).where(eq(productTags.productId, productId));
  if (assignments.length > 0) await tx.insert(productTags).values(assignments);
}
