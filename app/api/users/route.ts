import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, readJsonObject, routeError } from '@/lib/api-utils';
import { assertContactIsFree, placeholderEmail, readContact } from '@/lib/customer-contact';
import { safeUserColumns } from '@/lib/user-columns';
import { user, userLoyaltyPoints } from '@/lib/schema';
import { v4 as uuidv4 } from 'uuid';
import { ne, or, isNull, eq } from 'drizzle-orm';

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    // Only fetch users that are not drivers (customer type or null for existing users)
    const allUsers = await db
      .select({
        user: safeUserColumns,
        loyaltyPoints: userLoyaltyPoints
      })
      .from(user)
      .leftJoin(userLoyaltyPoints, eq(user.id, userLoyaltyPoints.userId))
      .where(
        or(
          ne(user.userType, 'driver'),
          isNull(user.userType)
        )
      );

    // Transform the data to match the expected format
            const usersWithPoints = allUsers.map(record => ({
          ...record.user,
          loyaltyPoints: record.loyaltyPoints ? {
            availablePoints: record.loyaltyPoints.availablePoints,
            pendingPoints: record.loyaltyPoints.pendingPoints,
            totalPointsEarned: record.loyaltyPoints.totalPointsEarned,
            totalPointsRedeemed: record.loyaltyPoints.totalPointsRedeemed,
            pointsExpiringSoon: record.loyaltyPoints.pointsExpiringSoon
          } : {
            availablePoints: 0,
            pendingPoints: 0,
            totalPointsEarned: 0,
            totalPointsRedeemed: 0,
            pointsExpiringSoon: 0
          }
        }));

    return NextResponse.json(usersWithPoints);
  } catch (error) {
    console.error('Error fetching users:', error);
    return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const contact = readContact(await readJsonObject(request));
    if (!contact.name) throw new InputError('Name is required');
    if (!contact.email && !contact.phone) throw new InputError('Either email or phone is required');
    await assertContactIsFree(contact);

    const newUser = {
      id: uuidv4(),
      name: contact.name,
      phone: contact.phone || null,
      email: contact.email || placeholderEmail(contact.phone!),
      note: contact.note || null,
      userType: 'customer', // Set as customer by default
      status: 'pending', // Set default status
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    
    await db.insert(user).values(newUser);
    
    return NextResponse.json(newUser, { status: 201 });
  } catch (error) {
    return routeError('users', error, 'Failed to create user', 'User with this email already exists');
  }
} 