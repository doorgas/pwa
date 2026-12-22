import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { addons } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const addon = await db.query.addons.findFirst({
      where: eq(addons.id, id),
    });

    if (!addon) {
      return NextResponse.json({ error: 'Addon not found' }, { status: 404 });
    }

    return NextResponse.json(addon);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to get addon' }, { status: 500 });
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
    const data = pickColumns(addons, await readJsonObject(req), ['title', 'price', 'description', 'image', 'groupId', 'sortOrder', 'isActive']);

    await db
      .update(addons)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(addons.id, id));

    const updatedAddon = await db.query.addons.findFirst({
      where: eq(addons.id, id),
    });

    if (!updatedAddon) {
      return NextResponse.json({ error: 'Addon not found' }, { status: 404 });
    }

    return NextResponse.json(updatedAddon);
  } catch (error) {
    return routeError('addons', error, 'Failed to update addon', 'This name or slug is already in use');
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
      .delete(addons)
      .where(eq(addons.id, id));

    return NextResponse.json({ message: 'Addon deleted successfully' });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to delete addon' }, { status: 500 });
  }
} 