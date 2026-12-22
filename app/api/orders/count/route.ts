import { NextResponse } from 'next/server';
import { count, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { serverError } from '@/lib/api-utils';
import { orders } from '@/lib/schema';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const [row] = await db.select({ pendingCount: count() }).from(orders).where(eq(orders.status, 'pending'));
    return NextResponse.json({ pendingCount: row.pendingCount });
  } catch (error) {
    return serverError('orders/count', error, 'Failed to fetch orders count');
  }
}
