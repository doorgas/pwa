import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { variationAttributeValues } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const value = await db.query.variationAttributeValues.findFirst({
      where: eq(variationAttributeValues.id, id),
    });

    if (!value) {
      return NextResponse.json({ error: 'Variation attribute value not found' }, { status: 404 });
    }

    return NextResponse.json(value);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to get variation attribute value' }, { status: 500 });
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
    const data = pickColumns(variationAttributeValues, await readJsonObject(req), ['value', 'slug', 'colorCode', 'image', 'description', 'sortOrder', 'isActive']);

    await db
      .update(variationAttributeValues)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(variationAttributeValues.id, id));

    const updatedValue = await db.query.variationAttributeValues.findFirst({
      where: eq(variationAttributeValues.id, id),
    });

    if (!updatedValue) {
      return NextResponse.json({ error: 'Variation attribute value not found' }, { status: 404 });
    }

    return NextResponse.json(updatedValue);
  } catch (error) {
    return routeError('variation-attribute-values', error, 'Failed to update variation attribute value', 'Value slug already exists for this attribute');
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
    
    // Check if value exists
    const value = await db.query.variationAttributeValues.findFirst({
      where: eq(variationAttributeValues.id, id),
    });

    if (!value) {
      return NextResponse.json({ error: 'Variation attribute value not found' }, { status: 404 });
    }

    await db
      .delete(variationAttributeValues)
      .where(eq(variationAttributeValues.id, id));

    return NextResponse.json({ message: 'Variation attribute value deleted successfully' });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to delete variation attribute value' }, { status: 500 });
  }
} 