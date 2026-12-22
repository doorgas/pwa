import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { refunds, orders, returns } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const allRefunds = await db
      .select({
        refund: refunds,
        order: {
          id: orders.id,
          orderNumber: orders.orderNumber
        },
        return: {
          id: returns.id,
          returnNumber: returns.returnNumber
        }
      })
      .from(refunds)
      .leftJoin(orders, eq(refunds.orderId, orders.id))
      .leftJoin(returns, eq(refunds.returnId, returns.id));
      
    return NextResponse.json(allRefunds);
  } catch (error) {
    console.error('Error fetching refunds:', error);
    return NextResponse.json({ error: 'Failed to fetch refunds' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    pickColumns(refunds, body, ['orderId', 'returnId', 'amount', 'reason', 'method', 'transactionId', 'notes']); // refuses values of the wrong type or length
    if (!(Number(body.amount) > 0)) throw new InputError('The refund amount must be greater than zero');
    const { 
      orderId, 
      returnId, 
      amount, 
      reason, 
      method, 
      transactionId, 
      notes 
    } = body as Record<string, any>;
    
    // Validate required fields
    if (!orderId || !amount) {
      return NextResponse.json({ error: 'OrderId and amount are required' }, { status: 400 });
    }
    
    const newRefund = {
      id: uuidv4(),
      orderId,
      returnId: returnId || null,
      amount: amount.toString(),
      reason: reason || null,
      method: method || 'original_payment',
      transactionId: transactionId || null,
      status: 'pending',
      processedBy: auth.admin.id,
      notes: notes || null,
    };
    
    await db.insert(refunds).values(newRefund);
    
    return NextResponse.json(newRefund, { status: 201 });
  } catch (error) {
    return routeError('refunds', error, 'Failed to create refund');
  }
} 