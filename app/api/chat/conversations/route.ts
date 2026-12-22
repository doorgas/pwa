import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, count, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/mysql-core';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asId, readJsonObject, routeError, serverError } from '@/lib/api-utils';
import { chatConversations, chatMessages, orders, user } from '@/lib/schema';

const MAX_CONVERSATIONS = 200;

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const customer = alias(user, 'customer');
    const driver = alias(user, 'driver');
    const conversations = await db
      .select({
        conversation: chatConversations,
        customer: { id: customer.id, name: customer.name, userType: customer.userType },
        driver: { id: driver.id, name: driver.name },
        orderNumber: orders.orderNumber,
      })
      .from(chatConversations)
      .leftJoin(customer, eq(chatConversations.customerId, customer.id))
      .leftJoin(driver, eq(chatConversations.driverId, driver.id))
      .leftJoin(orders, eq(chatConversations.orderId, orders.id))
      .where(
        and(
          eq(chatConversations.isActive, true),
          // Include support conversations (null driverId) and admin conversations
          or(isNull(chatConversations.driverId), eq(chatConversations.driverId, auth.admin.id))
        )
      )
      .orderBy(desc(chatConversations.lastMessageAt))
      .limit(MAX_CONVERSATIONS);

    const ids = conversations.map((row) => row.conversation.id);
    const [unreadRows, lastMessages] = await Promise.all([
      ids.length > 0
        ? db
            .select({ conversationId: chatMessages.conversationId, unread: count() })
            .from(chatMessages)
            .where(
              and(
                inArray(chatMessages.conversationId, ids),
                eq(chatMessages.senderKind, 'user'),
                eq(chatMessages.isRead, false)
              )
            )
            .groupBy(chatMessages.conversationId)
        : [],
      // One index lookup per conversation; the pool limits how many run at once.
      Promise.all(
        ids.map((id) =>
          db
            .select({
              id: chatMessages.id,
              message: chatMessages.message,
              senderId: chatMessages.senderId,
              senderKind: chatMessages.senderKind,
              createdAt: chatMessages.createdAt,
            })
            .from(chatMessages)
            .where(eq(chatMessages.conversationId, id))
            .orderBy(desc(chatMessages.createdAt))
            .limit(1)
        )
      ),
    ]);
    const unreadById = new Map(unreadRows.map((row) => [row.conversationId, row.unread]));

    return NextResponse.json({
      conversations: conversations.map(({ conversation, customer, driver, orderNumber }, index) => {
        const userType = customer?.userType || 'customer';
        const [last] = lastMessages[index];
        return {
          id: conversation.id,
          customerId: conversation.customerId || '',
          driverId: conversation.driverId || '',
          orderId: conversation.orderId || null,
          agoraChannelName: conversation.agoraChannelName || '',
          isActive: conversation.isActive || false,
          lastMessageAt: conversation.lastMessageAt || conversation.createdAt,
          createdAt: conversation.createdAt,
          customerName: customer?.name || 'Unknown Customer',
          driverName: conversation.driverId ? driver?.name || 'Unknown Driver' : 'Support Team',
          customerEmail: null,
          driverEmail: null,
          userType,
          lastMessage: last
            ? {
                ...last,
                senderName:
                  last.senderKind === 'support_bot' ? 'Support Team' : userType === 'driver' ? 'Driver' : 'Customer',
              }
            : null,
          unreadCount: unreadById.get(conversation.id) || 0,
          orderNumber: orderNumber || null,
        };
      }),
    });
  } catch (error) {
    return serverError('chat/conversations', error);
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(request);
    const customerId = asId(body.customerId);
    const orderId = asId(body.orderId);
    if (!customerId) throw new InputError('customerId is required');

    const [customer] = await db.select({ id: user.id }).from(user).where(eq(user.id, customerId)).limit(1);
    if (!customer) throw new InputError('Customer not found', 404);
    if (orderId) {
      const [order] = await db.select({ id: orders.id }).from(orders).where(eq(orders.id, orderId)).limit(1);
      if (!order) throw new InputError('Order not found', 404);
    }

    const now = new Date();
    const [existing] = await db
      .select()
      .from(chatConversations)
      .where(
        and(
          eq(chatConversations.isActive, true),
          orderId
            ? eq(chatConversations.orderId, orderId)
            : and(
                isNull(chatConversations.orderId),
                eq(chatConversations.customerId, customerId),
                isNull(chatConversations.driverId)
              )
        )
      )
      .limit(1);
    if (existing) {
      await db
        .update(chatConversations)
        .set({ lastMessageAt: now, updatedAt: now })
        .where(eq(chatConversations.id, existing.id));
      return NextResponse.json({ conversation: { ...existing, lastMessageAt: now, updatedAt: now } });
    }

    const id = randomUUID();
    const conversation = {
      id,
      customerId,
      driverId: null, // support conversations have no driver
      orderId, // null for general support
      agoraChannelName: `support_${id.replace(/-/g, '_')}`,
      isActive: true,
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(chatConversations).values(conversation);
    return NextResponse.json({ conversation });
  } catch (error) {
    return routeError('chat/conversations', error, 'Internal server error');
  }
}
