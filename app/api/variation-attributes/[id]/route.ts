import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { variationAttributes, variationAttributeValues } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const includeValues = searchParams.get('includeValues') === 'true';

    if (includeValues) {
      // Fetch attribute with its values
      const attributeWithValues = await db
        .select({
          attribute: variationAttributes,
          value: variationAttributeValues
        })
        .from(variationAttributes)
        .leftJoin(variationAttributeValues, eq(variationAttributes.id, variationAttributeValues.attributeId))
        .where(eq(variationAttributes.id, id));

      if (attributeWithValues.length === 0) {
        return NextResponse.json({ error: 'Variation attribute not found' }, { status: 404 });
      }

      const attribute = attributeWithValues[0].attribute;
      const values = attributeWithValues
        .filter(row => row.value !== null)
        .map(row => row.value);

      return NextResponse.json({ ...attribute, values });
    } else {
      // Fetch only attribute
      const attribute = await db.query.variationAttributes.findFirst({
        where: eq(variationAttributes.id, id),
      });

      if (!attribute) {
        return NextResponse.json({ error: 'Variation attribute not found' }, { status: 404 });
      }

      return NextResponse.json(attribute);
    }
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to get variation attribute' }, { status: 500 });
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
    const data = pickColumns(variationAttributes, await readJsonObject(req), ['name', 'slug', 'description', 'type', 'sortOrder', 'isActive']);

    await db
      .update(variationAttributes)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(variationAttributes.id, id));

    const updatedAttribute = await db.query.variationAttributes.findFirst({
      where: eq(variationAttributes.id, id),
    });

    if (!updatedAttribute) {
      return NextResponse.json({ error: 'Variation attribute not found' }, { status: 404 });
    }

    return NextResponse.json(updatedAttribute);
  } catch (error) {
    return routeError('variation-attributes', error, 'Failed to update variation attribute', 'Attribute name or slug already exists');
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
    
    // Check if attribute exists
    const attribute = await db.query.variationAttributes.findFirst({
      where: eq(variationAttributes.id, id),
    });

    if (!attribute) {
      return NextResponse.json({ error: 'Variation attribute not found' }, { status: 404 });
    }

    // Delete attribute (this will cascade delete values due to foreign key constraint)
    await db
      .delete(variationAttributes)
      .where(eq(variationAttributes.id, id));

    return NextResponse.json({ message: 'Variation attribute deleted successfully' });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to delete variation attribute' }, { status: 500 });
  }
} 