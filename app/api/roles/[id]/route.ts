import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, readJsonObject, routeError } from '@/lib/api-utils';
import { adminName, rolePermissions } from '@/lib/admin-input';
import { adminRoles, adminUsers } from '@/lib/schema';
import { eq } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const role = await db.select().from(adminRoles).where(eq(adminRoles.id, id));
    
    if (role.length === 0) {
      return NextResponse.json({ error: 'Role not found' }, { status: 404 });
    }
    
    return NextResponse.json(role[0]);
  } catch (error) {
    console.error('Error fetching role:', error);
    return NextResponse.json({ error: 'Failed to fetch role' }, { status: 500 });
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
    const body = await readJsonObject(req);
    const name = adminName(body.name);
    const permissions = rolePermissions(body.permissions);
    
    await db.update(adminRoles)
      .set({
        name,
        permissions,
        updatedAt: new Date(),
      })
      .where(eq(adminRoles.id, id));
    // The role name is also stored with each admin.
    await db.update(adminUsers).set({ role: name }).where(eq(adminUsers.roleId, id));
    
    const updatedRole = await db.select().from(adminRoles).where(eq(adminRoles.id, id));
    
    if (updatedRole.length === 0) {
      return NextResponse.json({ error: 'Role not found' }, { status: 404 });
    }
    
    return NextResponse.json(updatedRole[0]);
  } catch (error) {
    return routeError('roles', error, 'Failed to update role');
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
    
    const [inUse] = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.roleId, id)).limit(1);
    if (inUse) throw new InputError('This role is still assigned to an admin', 409);

    await db.delete(adminRoles).where(eq(adminRoles.id, id));
    return NextResponse.json({ message: 'Role deleted successfully' });
  } catch (error) {
    return routeError('roles', error, 'Failed to delete role');
  }
} 