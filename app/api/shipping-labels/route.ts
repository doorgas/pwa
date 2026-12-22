import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, readJsonObject, routeError } from '@/lib/api-utils';
import { pickColumns } from '@/lib/pick-columns';
import { shippingLabels, orders } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const allShippingLabels = await db
      .select({
        shippingLabel: shippingLabels,
        order: {
          id: orders.id,
          orderNumber: orders.orderNumber,
          email: orders.email
        }
      })
      .from(shippingLabels)
      .leftJoin(orders, eq(shippingLabels.orderId, orders.id));
      
    return NextResponse.json(allShippingLabels);
  } catch (error) {
    console.error('Error fetching shipping labels:', error);
    return NextResponse.json({ error: 'Failed to fetch shipping labels' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    pickColumns(shippingLabels, body, ['orderId', 'carrier', 'service', 'trackingNumber', 'labelUrl', 'cost', 'weight']); // refuses values of the wrong type or length
    if (body.labelUrl && !/^https?:\/\//i.test(String(body.labelUrl))) throw new InputError('The label URL must start with https://');
    const { 
      orderId, 
      carrier, 
      service, 
      trackingNumber, 
      labelUrl, 
      cost, 
      weight, 
      dimensions 
    } = body as Record<string, any>;
    
    // Validate required fields
    if (!orderId || !carrier || !trackingNumber) {
      return NextResponse.json({ error: 'OrderId, carrier, and trackingNumber are required' }, { status: 400 });
    }
    
    const newShippingLabel = {
      id: uuidv4(),
      orderId,
      carrier,
      service: service || null,
      trackingNumber,
      labelUrl: labelUrl || null,
      cost: cost ? cost.toString() : null,
      weight: weight ? weight.toString() : null,
      dimensions: dimensions ? JSON.stringify(dimensions) : null,
      status: 'created',
    };
    
    await db.insert(shippingLabels).values(newShippingLabel);
    
    return NextResponse.json(newShippingLabel, { status: 201 });
  } catch (error) {
    return routeError('shipping-labels', error, 'Failed to create shipping label');
  }
} 