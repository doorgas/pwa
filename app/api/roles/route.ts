import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { readJsonObject, routeError } from '@/lib/api-utils';
import { adminName, rolePermissions } from '@/lib/admin-input';
import { adminRoles } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const roles = await db.select().from(adminRoles);
    return NextResponse.json(roles);
  } catch (error) {
    console.error('Error fetching roles:', error);
    return NextResponse.json({ error: 'Failed to fetch roles' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    
    const newRole = {
      id: uuidv4(),
      name: adminName(body.name),
      permissions: rolePermissions(body.permissions),
    };
    
    await db.insert(adminRoles).values(newRole);
    
    return NextResponse.json(newRole, { status: 201 });
  } catch (error) {
    return routeError('roles', error, 'Failed to create role');
  }
} 