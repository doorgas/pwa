import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { routeError } from '@/lib/api-utils';
import { variationAttributeValues, variationAttributes } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const attributeId = searchParams.get('attributeId');
    
    // Build base query
    const baseQuery = db
      .select({
        value: variationAttributeValues,
        attribute: {
          id: variationAttributes.id,
          name: variationAttributes.name,
          type: variationAttributes.type
        }
      })
      .from(variationAttributeValues)
      .leftJoin(variationAttributes, eq(variationAttributeValues.attributeId, variationAttributes.id))
      .orderBy(variationAttributeValues.sortOrder);

    // Apply filters
    const allValues = attributeId 
      ? await baseQuery.where(eq(variationAttributeValues.attributeId, attributeId))
      : await baseQuery.where(eq(variationAttributeValues.isActive, true));
    
    return NextResponse.json(allValues);
  } catch (error) {
    console.error('Error fetching variation attribute values:', error);
    return NextResponse.json({ error: 'Failed to fetch variation attribute values' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { 
      attributeId, 
      value, 
      slug, 
      colorCode, 
      image, 
      description, 
      sortOrder, 
      isActive 
    } = await req.json();
    
    // Validate required fields
    if (!attributeId || !value) {
      return NextResponse.json({ error: 'AttributeId and value are required' }, { status: 400 });
    }

    // Check if attribute exists
    const attribute = await db.query.variationAttributes.findFirst({
      where: eq(variationAttributes.id, attributeId),
    });

    if (!attribute) {
      return NextResponse.json({ error: 'Variation attribute not found' }, { status: 404 });
    }
    
    const newValue = {
      id: uuidv4(),
      attributeId,
      value,
      slug: slug || value.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''),
      colorCode: colorCode || null,
      image: image || null,
      description: description || null,
      sortOrder: sortOrder || 0,
      isActive: isActive !== undefined ? isActive : true,
    };
    
    await db.insert(variationAttributeValues).values(newValue);
    
    return NextResponse.json(newValue, { status: 201 });
  } catch (error) {
    return routeError('variation-attributes', error, 'Failed to create variation attribute value', 'Value slug already exists for this attribute');
  }
} 