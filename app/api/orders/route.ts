import { randomBytes, randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import {
  InputError,
  asId,
  asNumber,
  asOptionalText,
  asStatus,
  asString,
  readJsonObject,
  routeError,
  serverError,
} from '@/lib/api-utils';
import { awardOrderPoints, getLoyaltySettings, redeemPoints } from '@/lib/loyalty';
import { getDriverSummaries, getItemsByOrder } from '@/lib/order-details';
import { orderItems, orders, pickupLocations, productVariants, products, user } from '@/lib/schema';
import { moveStock } from '@/lib/stock';
import { getStockManagementSettingDirect } from '@/lib/stockManagement';
import { safeUserColumns } from '@/lib/user-columns';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const assignedDriverId = asId(new URL(req.url).searchParams.get('assignedDriverId'));

    const rows = await db
      .select({ order: orders, user: safeUserColumns, pickupLocation: pickupLocations })
      .from(orders)
      .leftJoin(user, eq(orders.userId, user.id))
      .leftJoin(pickupLocations, eq(orders.pickupLocationId, pickupLocations.id))
      .where(assignedDriverId ? eq(orders.assignedDriverId, assignedDriverId) : undefined)
      .orderBy(desc(orders.createdAt));

    const [itemsByOrder, driversById] = await Promise.all([
      getItemsByOrder(rows.map((row) => row.order.id)),
      getDriverSummaries(rows.flatMap((row) => row.order.assignedDriverId ?? [])),
    ]);

    return NextResponse.json(
      rows.map((row) => ({
        ...row.order,
        user: row.user,
        pickupLocation: row.pickupLocation,
        items: itemsByOrder.get(row.order.id) ?? [],
        assignedDriver: driversById.get(row.order.assignedDriverId ?? '') ?? null,
      }))
    );
  } catch (error) {
    return serverError('orders', error, 'Failed to fetch orders');
  }
}

const MAX_AMOUNT = 99_999_999;

function amount(value: unknown, label: string): number {
  if (value === undefined || value === null || value === '') return 0;
  const parsed = asNumber(value, 0, MAX_AMOUNT);
  if (parsed === null) throw new InputError(`Invalid ${label}`);
  return parsed;
}

function readItem(raw: unknown) {
  const item = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const productId = asId(item.productId);
  const productName = asString(item.productName);
  if (!productId || !productName) throw new InputError('Every item needs a product');

  const weight = amount(item.weightQuantity, `weight for ${productName}`);
  const quantity = asNumber(item.quantity, 0, 1_000_000);
  if (quantity === null || !Number.isInteger(quantity) || (quantity === 0 && weight === 0)) {
    throw new InputError(`Invalid quantity for ${productName}`);
  }

  const addons = Array.isArray(item.addons)
    ? item.addons.slice(0, 100).map((entry) => {
        const addon = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
        return {
          addonId: asId(addon.addonId),
          addonTitle: asString(addon.addonTitle) || asString(addon.title) || asString(addon.name) || 'Unknown Addon',
          price: asNumber(addon.price, 0, MAX_AMOUNT) ?? 0,
          quantity: asNumber(addon.quantity, 0, 1_000_000) || 1,
        };
      })
    : [];

  return {
    productId,
    variantId: asId(item.variantId),
    productName,
    variantTitle: asOptionalText(item.variantTitle, 255) || null,
    sku: asOptionalText(item.sku, 100) || null,
    quantity,
    weight,
    weightUnit: asOptionalText(item.weightUnit, 10) || null,
    price: amount(item.price, `price for ${productName}`),
    totalPrice: amount(item.totalPrice, `total for ${productName}`),
    addons: addons.length > 0 ? addons : null,
  };
}

const TEXT_FIELDS = {
  billingFirstName: 100,
  billingLastName: 100,
  billingAddress1: 255,
  billingAddress2: 255,
  billingCity: 100,
  billingState: 100,
  billingPostalCode: 20,
  billingCountry: 100,
  shippingFirstName: 100,
  shippingLastName: 100,
  shippingAddress1: 255,
  shippingAddress2: 255,
  shippingCity: 100,
  shippingState: 100,
  shippingPostalCode: 20,
  shippingCountry: 100,
  notes: 10_000,
} as const;

/**
 * Create an order on behalf of a customer. The admin decides the prices, so the
 * amounts are taken as entered. Order, items, stock and points are written in
 * one transaction: either all of it happens or none of it.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(req);

    const email = asString(body.email);
    if (!email || !Array.isArray(body.items) || body.items.length === 0) {
      throw new InputError('Email and items are required');
    }
    if (body.items.length > 500) throw new InputError('Too many items in one order');
    const items = body.items.map(readItem);

    const subtotal = amount(body.subtotal, 'subtotal');
    const totalAmount = amount(body.totalAmount, 'total amount');
    if (!subtotal || body.totalAmount === undefined) throw new InputError('Subtotal and total amount are required');

    const status = asStatus(body.status ?? 'pending');
    const paymentStatus = asStatus(body.paymentStatus ?? 'pending');
    const deliveryStatus = asStatus(body.deliveryStatus ?? 'pending');
    const orderType = asStatus(body.orderType ?? 'delivery');
    if (!status || !paymentStatus || !deliveryStatus || !orderType) throw new InputError('Invalid order status or type');

    const userId = asId(body.userId);
    const pointsToRedeem = asNumber(body.pointsToRedeem ?? 0, 0, 100_000_000);
    if (pointsToRedeem === null || !Number.isInteger(pointsToRedeem)) throw new InputError('Invalid number of points');
    const pointsDiscountAmount = amount(body.pointsDiscountAmount, 'points discount');
    if (pointsToRedeem > 0 && !userId) throw new InputError('Points can only be used by a registered customer');

    const texts = Object.fromEntries(
      Object.entries(TEXT_FIELDS).map(([field, max]) => [field, asOptionalText(body[field], max) || null])
    ) as Record<keyof typeof TEXT_FIELDS, string | null>;

    const productIds = [...new Set(items.map((item) => item.productId))];
    const variantIds = [...new Set(items.flatMap((item) => item.variantId ?? []))];
    const [stockManaged, loyalty, productRows, variantRows] = await Promise.all([
      getStockManagementSettingDirect(),
      getLoyaltySettings(),
      db.select({ id: products.id, costPrice: products.costPrice }).from(products).where(inArray(products.id, productIds)),
      variantIds.length > 0
        ? db
            .select({ id: productVariants.id, costPrice: productVariants.costPrice })
            .from(productVariants)
            .where(inArray(productVariants.id, variantIds))
        : [],
    ]);
    const productCosts = new Map(productRows.map((row) => [row.id, Number(row.costPrice) || null]));
    const variantCosts = new Map(variantRows.map((row) => [row.id, Number(row.costPrice) || null]));

    if (pointsToRedeem > 0) {
      if (!loyalty.enabled) throw new InputError('The loyalty programme is switched off');
      if (pointsToRedeem < loyalty.redemptionMinimum) {
        throw new InputError(`At least ${loyalty.redemptionMinimum} points are required for redemption`);
      }
    }

    const now = new Date();
    const orderId = randomUUID();
    const orderNumber = `ORD-${now.getTime()}-${randomBytes(4).toString('hex').toUpperCase()}`;

    await db.transaction(async (tx) => {
      await tx.insert(orders).values({
        id: orderId,
        orderNumber,
        userId,
        email,
        phone: asOptionalText(body.phone, 20) || null,
        status,
        paymentStatus,
        fulfillmentStatus: 'pending',
        subtotal: subtotal.toFixed(2),
        taxAmount: amount(body.taxAmount, 'tax').toFixed(2),
        shippingAmount: amount(body.shippingAmount, 'shipping amount').toFixed(2),
        discountAmount: amount(body.discountAmount, 'discount').toFixed(2),
        totalAmount: totalAmount.toFixed(2),
        currency: /^[A-Z]{3}$/.test(String(body.currency)) ? String(body.currency) : 'USD',
        orderType,
        pickupLocationId: asId(body.pickupLocationId),
        assignedDriverId: asId(body.assignedDriverId),
        deliveryStatus,
        pointsToRedeem,
        pointsDiscountAmount: pointsDiscountAmount.toFixed(2),
        ...texts,
        createdAt: now,
        updatedAt: now,
      });

      await tx.insert(orderItems).values(
        items.map((item) => {
          const costPrice =
            (item.variantId ? variantCosts.get(item.variantId) : productCosts.get(item.productId)) ?? null;
          // The cost of products sold by weight is stored per kg, the weight in grams.
          const totalCost = costPrice ? costPrice * (item.weight > 0 ? item.weight / 1000 : item.quantity) : null;
          return {
            id: randomUUID(),
            orderId,
            productId: item.productId,
            variantId: item.variantId,
            productName: item.productName,
            variantTitle: item.variantTitle,
            sku: item.sku,
            quantity: item.quantity,
            price: item.price.toFixed(2),
            costPrice: costPrice ? costPrice.toFixed(2) : null,
            totalPrice: item.totalPrice.toFixed(2),
            totalCost: totalCost ? totalCost.toFixed(2) : null,
            productImage: null,
            // Stored as JSON text, the format every reader of this column expects.
            addons: item.addons ? JSON.stringify(item.addons) : null,
            weightQuantity: item.weight.toFixed(2),
            weightUnit: item.weightUnit,
            createdAt: now,
          };
        })
      );

      // Stock leaves the shelf when the order is created, not when it is completed.
      if (stockManaged && status !== 'cancelled') {
        await moveStock(
          tx,
          items.map((item) => ({ ...item, weightQuantity: item.weight })),
          'out',
          {
            reason: 'Order Created - Stock Sold',
            reference: orderNumber,
            notes: `Sold with order ${orderNumber}`,
            adminId: auth.admin.id,
          }
        );
      }

      if (userId) {
        if (pointsToRedeem > 0) {
          await redeemPoints(tx, {
            userId,
            orderId,
            points: pointsToRedeem,
            discount: pointsDiscountAmount,
            description: `Redeemed at checkout for order #${orderNumber}`,
            adminId: auth.admin.id,
          });
        }
        if (status !== 'cancelled') {
          await awardOrderPoints(
            tx,
            { userId, orderId, orderNumber, total: totalAmount, subtotal, completed: status === 'completed' },
            loyalty
          );
        }
      }
    });

    const [[created], itemsByOrder] = await Promise.all([
      db.select().from(orders).where(eq(orders.id, orderId)).limit(1),
      getItemsByOrder([orderId]),
    ]);
    return NextResponse.json(
      { ...created, items: itemsByOrder.get(orderId) ?? [], orderId, orderNumber },
      { status: 201 }
    );
  } catch (error) {
    return routeError('orders', error, 'Failed to create order');
  }
}
