import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getAdminUser } from '@/lib/admin-user';

/**
 * Every API route handler starts with:
 *
 *   const auth = await requireAdmin();
 *   if (!auth.ok) return auth.response;
 *
 * middleware.ts is only the first line of defence. The acting admin is always
 * `auth.admin.id`, never an id from the request.
 */
export interface SessionAdmin {
  id: string;
  email: string;
  name: string | null;
}

export type AdminAuthResult = { ok: true; admin: SessionAdmin } | { ok: false; response: NextResponse };

export async function requireAdmin(): Promise<AdminAuthResult> {
  const session = await getServerSession(authOptions);
  const id = session?.user?.id;
  if (id) {
    try {
      const admin = await getAdminUser(id);
      if (admin) return { ok: true, admin: { id: admin.id, email: admin.email, name: admin.name } };
    } catch (error) {
      console.error('[auth] could not load the admin:', error);
      return {
        ok: false,
        response: NextResponse.json({ success: false, error: 'Service temporarily unavailable' }, { status: 503 }),
      };
    }
  }
  return {
    ok: false,
    response: NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 }),
  };
}
