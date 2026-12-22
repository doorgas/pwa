import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asId, readJsonObject, routeError } from '@/lib/api-utils';
import { adminEmail, adminName, adminPassword } from '@/lib/admin-input';
import { adminUsers, adminRoles } from '@/lib/schema';
import bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import { eq } from 'drizzle-orm';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const admins = await db
      .select({
        admin: adminUsers,
        role: {
          id: adminRoles.id,
          name: adminRoles.name,
          permissions: adminRoles.permissions
        }
      })
      .from(adminUsers)
      .leftJoin(adminRoles, eq(adminUsers.roleId, adminRoles.id));

    // Remove passwords from response and format data
    const adminsWithoutPasswords = admins.map(({ admin, role }) => ({
      admin: {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        roleId: admin.roleId,
        role: admin.role,
        createdAt: admin.createdAt,
        updatedAt: admin.updatedAt
      },
      role
    }));

    return NextResponse.json(adminsWithoutPasswords);
  } catch (error) {
    console.error('Error fetching admins:', error);
    return NextResponse.json({ error: 'Failed to fetch admins' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);
    const email = adminEmail(body.email);
    const name = adminName(body.name);
    const password = adminPassword(body.password);
    const roleId = asId(body.roleId);
    if (!roleId) throw new InputError('Invalid role ID');

    const [roleData] = await db.select().from(adminRoles).where(eq(adminRoles.id, roleId)).limit(1);
    if (!roleData) throw new InputError('Invalid role ID');

    const newAdmin = {
      id: uuidv4(),
      email,
      name,
      roleId,
      role: roleData.name, // Set the role name
    };
    await db.insert(adminUsers).values({ ...newAdmin, password: await bcrypt.hash(password, 10) });

    return NextResponse.json(newAdmin, { status: 201 });
  } catch (error) {
    return routeError('admins', error, 'Failed to create admin', 'An admin with this email already exists');
  }
}
