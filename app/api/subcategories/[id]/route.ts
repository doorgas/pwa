import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { subcategories } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const subcategory = await db.query.subcategories.findFirst({
      where: eq(subcategories.id, id),
    });

    if (!subcategory) {
      return NextResponse.json({ error: 'Subcategory not found' }, { status: 404 });
    }

    return NextResponse.json(subcategory);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to get subcategory' }, { status: 500 });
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
    const data = pickColumns(subcategories, await readJsonObject(req), ['name', 'slug', 'description', 'image', 'categoryId', 'sortOrder', 'isActive']);

    await db
      .update(subcategories)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(subcategories.id, id));

    const updatedSubcategory = await db.query.subcategories.findFirst({
      where: eq(subcategories.id, id),
    });

    if (!updatedSubcategory) {
      return NextResponse.json({ error: 'Subcategory not found' }, { status: 404 });
    }

    return NextResponse.json(updatedSubcategory);
  } catch (error) {
    return routeError('subcategories', error, 'Failed to update subcategory', 'This name or slug is already in use');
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
      .delete(subcategories)
      .where(eq(subcategories.id, id));

    return NextResponse.json({ message: 'Subcategory deleted successfully' });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to delete subcategory' }, { status: 500 });
  }
} 