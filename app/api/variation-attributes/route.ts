import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { routeError } from '@/lib/api-utils';
import { variationAttributes, variationAttributeValues } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const includeValues = searchParams.get('includeValues') === 'true';
    
    if (includeValues) {
      // Fetch attributes with their values
      const allAttributes = await db
        .select({
          attribute: variationAttributes,
          value: variationAttributeValues
        })
        .from(variationAttributes)
        .leftJoin(variationAttributeValues, eq(variationAttributes.id, variationAttributeValues.attributeId))
        .where(eq(variationAttributes.isActive, true))
        .orderBy(variationAttributes.sortOrder, variationAttributeValues.sortOrder);

      // Group the results by attribute
      const groupedAttributes = allAttributes.reduce((acc: any, row) => {
        const attrId = row.attribute.id;
        if (!acc[attrId]) {
          acc[attrId] = {
            ...row.attribute,
            values: []
          };
        }
        if (row.value && row.value.isActive) {
          acc[attrId].values.push(row.value);
        }
        return acc;
      }, {});

      return NextResponse.json(Object.values(groupedAttributes));
    } else {
      // Fetch only attributes
      const allAttributes = await db
        .select()
        .from(variationAttributes)
        .where(eq(variationAttributes.isActive, true))
        .orderBy(variationAttributes.sortOrder);
        
      return NextResponse.json(allAttributes);
    }
  } catch (error) {
    console.error('Error fetching variation attributes:', error);
    return NextResponse.json({ error: 'Failed to fetch variation attributes' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { name, slug, description, type, sortOrder, isActive } = await req.json();
    
    // Validate required fields
    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }
    
    const newAttribute = {
      id: uuidv4(),
      name,
      slug: slug || name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, ''),
      description: description || null,
      type: type || 'select',
      sortOrder: sortOrder || 0,
      isActive: isActive !== undefined ? isActive : true,
    };
    
    await db.insert(variationAttributes).values(newAttribute);
    
    return NextResponse.json(newAttribute, { status: 201 });
  } catch (error) {
    return routeError('variation-attributes', error, 'Failed to create variation attribute', 'Attribute name or slug already exists');
  }
} 