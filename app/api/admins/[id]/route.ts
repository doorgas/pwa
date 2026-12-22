import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { forgetAdminUser } from '@/lib/admin-user';
import { InputError, asId, readJsonObject, routeError } from '@/lib/api-utils';
import { adminEmail, adminName, adminPassword } from '@/lib/admin-input';
import { adminUsers, adminRoles } from '@/lib/schema';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcrypt';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const [adminData] = await db
      .select({
        admin: adminUsers,
        role: {
          id: adminRoles.id,
          name: adminRoles.name,
          permissions: adminRoles.permissions
        }
      })
      .from(adminUsers)
      .leftJoin(adminRoles, eq(adminUsers.roleId, adminRoles.id))
      .where(eq(adminUsers.id, id))
      .limit(1);

    if (!adminData) {
      return NextResponse.json({ error: 'Admin not found' }, { status: 404 });
    }

    // Don't return password
    const { password, ...adminWithoutPassword } = adminData.admin;

    return NextResponse.json({
      ...adminWithoutPassword,
      role: adminData.role
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to get admin' }, { status: 500 });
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

    const data: Partial<typeof adminUsers.$inferInsert> = { updatedAt: new Date() };
    if (body.email !== undefined) data.email = adminEmail(body.email);
    if (body.name !== undefined) data.name = adminName(body.name);
    // The form sends no password (or an empty one) to keep the current password.
    if (body.password) data.password = await bcrypt.hash(adminPassword(body.password), 10);
    if (body.roleId !== undefined) {
      const roleId = asId(body.roleId);
      const [roleData] = roleId ? await db.select().from(adminRoles).where(eq(adminRoles.id, roleId)).limit(1) : [];
      if (!roleData) throw new InputError('Invalid role ID');
      data.roleId = roleData.id;
      data.role = roleData.name;
    }

    await db.update(adminUsers).set(data).where(eq(adminUsers.id, id));
    // A new password signs this admin out everywhere.
    forgetAdminUser(id);

    // Get updated admin with role information
    const [updatedAdminData] = await db
      .select({
        admin: adminUsers,
        role: {
          id: adminRoles.id,
          name: adminRoles.name,
          permissions: adminRoles.permissions
        }
      })
      .from(adminUsers)
      .leftJoin(adminRoles, eq(adminUsers.roleId, adminRoles.id))
      .where(eq(adminUsers.id, id))
      .limit(1);

    if (!updatedAdminData) {
      return NextResponse.json({ error: 'Admin not found' }, { status: 404 });
    }

    // Don't return password
    const { password, ...adminWithoutPassword } = updatedAdminData.admin;

    return NextResponse.json({
      ...adminWithoutPassword,
      role: updatedAdminData.role
    });
  } catch (error) {
    return routeError('admins', error, 'Failed to update admin', 'An admin with this email already exists');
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
    
    // Whoever deletes an admin stays signed in, so at least one admin always remains.
    if (id === auth.admin.id) throw new InputError('You cannot delete your own account', 409);

    const [result] = await db.delete(adminUsers).where(eq(adminUsers.id, id));
    forgetAdminUser(id);
    if (result.affectedRows === 0) throw new InputError('Admin not found', 404);

    return NextResponse.json({ message: 'Admin deleted successfully' });
  } catch (error) {
    return routeError('admins', error, 'Failed to delete admin');
  }
} 