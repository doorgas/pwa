import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { asString, clampInt, readJsonObject, routeError } from '@/lib/api-utils';
import { getDriverStats } from '@/lib/driver-stats';
import { pickColumns } from '@/lib/pick-columns';
import { drivers, user } from '@/lib/schema';
import { eq, and, like, or, desc, count } from 'drizzle-orm';
import { v4 as uuidv4 } from 'uuid';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    // Match the text literally: % and _ are wildcards in LIKE.
    const search = (searchParams.get('search') || '').slice(0, 100).replace(/[\\%_]/g, '\\$&');
    const status = searchParams.get('status') || '';
    const page = clampInt(searchParams.get('page'), 1, 1, 100_000);
    const limit = clampInt(searchParams.get('limit'), 10, 1, 1000);
    const offset = (page - 1) * limit;

    // Build where conditions
    const whereConditions = [];
    
    if (search) {
      whereConditions.push(
        or(
          like(user.name, `%${search}%`),
          like(user.email, `%${search}%`),
          like(user.phone, `%${search}%`),
          like(drivers.licenseNumber, `%${search}%`),
          like(drivers.vehiclePlateNumber, `%${search}%`)
        )
      );
    }

    if (status) {
      whereConditions.push(eq(drivers.status, status));
    }

    // Get drivers with user details
    const driversData = await db
      .select({
        driver: drivers,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          city: user.city,
          address: user.address,
          createdAt: user.createdAt,
        }
      })
      .from(drivers)
      .innerJoin(user, eq(drivers.userId, user.id))
      .where(whereConditions.length > 0 ? and(...whereConditions) : undefined)
      .orderBy(desc(drivers.createdAt))
      .limit(limit)
      .offset(offset);

    // Get total count
    const totalCountResult = await db
      .select({ count: count() })
      .from(drivers)
      .innerJoin(user, eq(drivers.userId, user.id))
      .where(whereConditions.length > 0 ? and(...whereConditions) : undefined);

    const totalCount = totalCountResult[0]?.count || 0;

    const statsOf = await getDriverStats(driversData.map((item) => item.driver.id));
    const driversWithStats = driversData.map((item) => ({ ...item, ...statsOf(item.driver.id) }));

    return NextResponse.json({
      drivers: driversWithStats,
      pagination: {
        page,
        limit,
        total: totalCount,
        pages: Math.ceil(totalCount / limit)
      }
    });

  } catch (error) {
    console.error('Error fetching drivers:', error);
    return NextResponse.json(
      { error: 'Failed to fetch drivers' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = (await readJsonObject(req)) as Record<string, any>;
    const {
      // User fields
      name,
      email,
      phone,
      city,
      address,
      state,
      postalCode,
      country,
      
      // Driver fields
      licenseNumber,
      vehicleType,
      vehicleMake,
      vehicleModel,
      vehicleYear,
      vehiclePlateNumber,
      vehicleColor,
      baseLocation,
      baseLatitude,
      baseLongitude,
      maxDeliveryRadius,
      emergencyContact,
      emergencyContactName,
      status = 'offline'
    } = body;

    // Validate required fields
    if (!asString(name) || !asString(email)) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }
    // Checks the type and length of every value that is about to be stored.
    pickColumns(user, body, ['name', 'email', 'phone', 'city', 'address', 'state', 'postalCode', 'country']);

    // Check if email already exists
    const existingUser = await db
      .select()
      .from(user)
      .where(eq(user.email, email))
      .limit(1);

    if (existingUser.length > 0) {
      return NextResponse.json(
        { error: 'Email already exists' },
        { status: 400 }
      );
    }

    // Check if license number already exists (only if license number is provided)
    if (licenseNumber) {
      const existingDriver = await db
        .select()
        .from(drivers)
        .where(eq(drivers.licenseNumber, licenseNumber))
        .limit(1);

      if (existingDriver.length > 0) {
        return NextResponse.json(
          { error: 'License number already exists' },
          { status: 400 }
        );
      }
    }

    const userId = uuidv4();
    const driverId = uuidv4();
    // The account and the driver profile are created together or not at all
    await db.transaction(async (tx) => {
      await tx.insert(user).values({
        id: userId,
        name,
        email,
        phone,
        city,
        address,
        state,
        postalCode,
        country,
        userType: 'driver', // Mark this user as a driver
        status: 'approved', // Set status to approved for new drivers
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Create driver record
      await tx.insert(drivers).values({
        id: driverId,
        userId,
        licenseNumber: licenseNumber || null,
        vehicleType: vehicleType || null,
        vehicleMake: vehicleMake || null,
        vehicleModel: vehicleModel || null,
        vehicleYear: vehicleYear || null,
        vehiclePlateNumber: vehiclePlateNumber || null,
        vehicleColor: vehicleColor || null,
        baseLocation: baseLocation || null,
        baseLatitude: baseLatitude || null,
        baseLongitude: baseLongitude || null,
        maxDeliveryRadius: maxDeliveryRadius || 50,
        emergencyContact: emergencyContact || null,
        emergencyContactName: emergencyContactName || null,
        status,
        isActive: true,
        dateOfJoining: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });

    return NextResponse.json(
      { message: 'Driver created successfully', driverId },
      { status: 201 }
    );

  } catch (error) {
    return routeError('drivers', error, 'Failed to create driver', 'This email or license number already exists');
  }
}