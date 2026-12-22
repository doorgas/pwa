import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { asString, readJsonObject, routeError } from '@/lib/api-utils';
import { getDriverStats } from '@/lib/driver-stats';
import { pickColumns } from '@/lib/pick-columns';
import { drivers, user, driverAssignments } from '@/lib/schema';
import { eq, and, ne, or } from 'drizzle-orm';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;

    // Get driver with user details
    const driverData = await db
      .select({
        driver: drivers,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          city: user.city,
          address: user.address,
          state: user.state,
          postalCode: user.postalCode,
          country: user.country,
          createdAt: user.createdAt,
        }
      })
      .from(drivers)
      .innerJoin(user, eq(drivers.userId, user.id))
      .where(eq(drivers.id, id))
      .limit(1);

    if (driverData.length === 0) {
      return NextResponse.json(
        { error: 'Driver not found' },
        { status: 404 }
      );
    }

    const statsOf = await getDriverStats([id]);
    const driverWithStats = { ...driverData[0], ...statsOf(id) };

    return NextResponse.json(driverWithStats);

  } catch (error) {
    console.error('Error fetching driver:', error);
    return NextResponse.json(
      { error: 'Failed to fetch driver' },
      { status: 500 }
    );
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
    const licenseNumber = asString(body.licenseNumber);

    // Get existing driver
    const existingDriver = await db
      .select()
      .from(drivers)
      .where(eq(drivers.id, id))
      .limit(1);

    if (existingDriver.length === 0) {
      return NextResponse.json(
        { error: 'Driver not found' },
        { status: 404 }
      );
    }

    const driverRecord = existingDriver[0];

    // Check if license number is being changed and if it already exists
    if (licenseNumber && licenseNumber !== driverRecord.licenseNumber) {
      const existingLicense = await db
        .select()
        .from(drivers)
        .where(and(
          eq(drivers.licenseNumber, licenseNumber),
          ne(drivers.id, id) // Exclude current driver
        ))
        .limit(1);

      if (existingLicense.length > 0) {
        return NextResponse.json(
          { error: 'License number already exists' },
          { status: 400 }
        );
      }
    }

    // Text fields are only changed when filled in; numbers and switches whenever they are sent.
    const filled = Object.fromEntries(Object.entries(body).filter(([, value]) => value !== '' && value !== null));
    const userUpdates = pickColumns(user, filled, ['name', 'phone', 'city', 'address', 'state', 'postalCode', 'country']);
    const driverUpdates = {
      ...pickColumns(drivers, filled, [
        'licenseNumber', 'vehicleType', 'vehicleMake', 'vehicleModel', 'vehicleYear', 'vehiclePlateNumber',
        'vehicleColor', 'baseLocation', 'maxDeliveryRadius', 'emergencyContact', 'emergencyContactName', 'status',
        'isActive',
      ]),
      ...pickColumns(drivers, body, ['baseLatitude', 'baseLongitude', 'currentLatitude', 'currentLongitude']),
    };

    await db.transaction(async (tx) => {
      if (Object.keys(userUpdates).length > 0) {
        await tx
          .update(user)
          .set({ ...userUpdates, userType: 'driver', updatedAt: new Date() })
          .where(eq(user.id, driverRecord.userId));
      }
      await tx
        .update(drivers)
        .set({ ...driverUpdates, updatedAt: new Date() })
        .where(eq(drivers.id, id));
    });

    return NextResponse.json({ message: 'Driver updated successfully' });

  } catch (error) {
    return routeError('drivers', error, 'Failed to update driver', 'License number already exists');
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

    // Check if driver exists
    const existingDriver = await db
      .select()
      .from(drivers)
      .where(eq(drivers.id, id))
      .limit(1);

    if (existingDriver.length === 0) {
      return NextResponse.json(
        { error: 'Driver not found' },
        { status: 404 }
      );
    }

    // Check if driver has active assignments
    const activeAssignments = await db
      .select()
      .from(driverAssignments)
      .where(
        and(
          eq(driverAssignments.driverId, id),
          eq(driverAssignments.isActive, true),
          or(
            eq(driverAssignments.deliveryStatus, 'assigned'),
            eq(driverAssignments.deliveryStatus, 'picked_up'),
            eq(driverAssignments.deliveryStatus, 'out_for_delivery')
          )
        )
      )
      .limit(1);

    if (activeAssignments.length > 0) {
      return NextResponse.json(
        { error: 'Cannot delete driver with active assignments' },
        { status: 400 }
      );
    }

    const driverRecord = existingDriver[0];

    // Delete driver record (this will cascade to assignments via foreign key)
    await db.delete(drivers).where(eq(drivers.id, id));

    // Optionally delete the user record as well
    // Note: You might want to keep the user record for audit purposes
    // await db.delete(user).where(eq(user.id, driverRecord.userId));

    return NextResponse.json({ message: 'Driver deleted successfully' });

  } catch (error) {
    console.error('Error deleting driver:', error);
    return NextResponse.json(
      { error: 'Failed to delete driver' },
      { status: 500 }
    );
  }
}