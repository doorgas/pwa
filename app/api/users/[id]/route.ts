import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asEnum, readJsonObject, routeError } from '@/lib/api-utils';
import { assertContactIsFree, placeholderEmail, readContact } from '@/lib/customer-contact';
import { safeUserColumns } from '@/lib/user-columns';
import { user } from '@/lib/schema';
import { eq } from 'drizzle-orm';
import { sendApprovalEmail, sendRejectionEmail } from '@/lib/email';

async function findUser(id: string) {
  const [found] = await db.select(safeUserColumns).from(user).where(eq(user.id, id)).limit(1);
  return found;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const foundUser = await findUser(id);

    if (!foundUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    return NextResponse.json(foundUser);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to get user' }, { status: 500 });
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
    const contact = readContact(body);
    const { name, phone, email, note } = contact;

    const status = body.status === undefined ? undefined : asEnum(body.status, ['pending', 'approved', 'suspended']);
    if (status === null) throw new InputError('Invalid status. Must be pending, approved, or suspended');
    if (name === '') throw new InputError('Name is required');
    if ((name !== undefined || email !== undefined || phone !== undefined) && !email && !phone) {
      throw new InputError('Either email or phone is required');
    }
    await assertContactIsFree(contact, id);

    const updateData: Partial<typeof user.$inferInsert> = {
      updatedAt: new Date(),
      ...(name !== undefined ? { name } : {}),
      ...(phone !== undefined ? { phone: phone || null } : {}),
      ...(email !== undefined ? { email: email || placeholderEmail(phone!) } : {}),
      ...(note !== undefined ? { note: note || null } : {}),
      ...(status !== undefined ? { status } : {}),
    };

    // Get the current user data before updating to check for status changes
    const currentUser = await findUser(id);

    if (!currentUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    await db
      .update(user)
      .set(updateData)
      .where(eq(user.id, id));

    const updatedUser = await findUser(id);

    if (!updatedUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // Send email if status changed and user has an email
    if (status !== undefined && status !== currentUser.status && updatedUser.email) {
      try {
        if (status === 'approved') {
          await sendApprovalEmail(updatedUser.email, updatedUser.name || undefined);
        } else if (status === 'pending' && currentUser.status === 'approved') {
          await sendRejectionEmail(updatedUser.email, updatedUser.name || undefined);
        }
      } catch (emailError) {
        console.error('Failed to send email:', emailError);
        // Don't fail the entire request if email fails
        // The user status update was successful, email is just a bonus
      }
    }

    return NextResponse.json(updatedUser);
  } catch (error) {
    return routeError('users', error, 'Failed to update user', 'User with this email already exists');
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
    
    await db
      .delete(user)
      .where(eq(user.id, id));

    return NextResponse.json({ message: 'User deleted successfully' });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: 'Failed to delete user' }, { status: 500 });
  }
} 