import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { and, asc, desc, eq, gt } from 'drizzle-orm';
import { db } from '@/lib/db';
import { requireAdmin } from '@/lib/api-auth';
import { InputError, asId, asString, badRequest, clampInt, readJsonObject, routeError, serverError } from '@/lib/api-utils';
import { chatConversations, chatMessages, user } from '@/lib/schema';

const SUPPORT = { senderName: 'Support Team', senderEmail: 'support@company.com' };

export async function GET(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const conversationId = asId(searchParams.get('conversationId'));
  const afterMessageId = asId(searchParams.get('afterMessageId'));
  const limit = clampInt(searchParams.get('limit'), 50, 1, 200);
  if (!conversationId) return badRequest('conversationId is required');

  try {
    let after: Date | null = null;
    if (afterMessageId) {
      const [message] = await db
        .select({ createdAt: chatMessages.createdAt })
        .from(chatMessages)
        .where(and(eq(chatMessages.id, afterMessageId), eq(chatMessages.conversationId, conversationId)))
        .limit(1);
      after = message?.createdAt ?? new Date();
    }

    // Polling continues after the last known message; opening a conversation shows the newest ones.
    const rows = await db
      .select({
        id: chatMessages.id,
        conversationId: chatMessages.conversationId,
        senderId: chatMessages.senderId,
        senderKind: chatMessages.senderKind,
        message: chatMessages.message,
        messageType: chatMessages.messageType,
        isRead: chatMessages.isRead,
        createdAt: chatMessages.createdAt,
        senderName: user.name,
        senderEmail: user.email,
      })
      .from(chatMessages)
      .leftJoin(user, eq(chatMessages.senderId, user.id))
      .where(and(eq(chatMessages.conversationId, conversationId), after ? gt(chatMessages.createdAt, after) : undefined))
      .orderBy(after ? asc(chatMessages.createdAt) : desc(chatMessages.createdAt))
      .limit(limit);
    if (!after) rows.reverse();

    return NextResponse.json({
      messages: rows.map((row) => ({
        ...row,
        ...(row.senderKind === 'support_bot'
          ? SUPPORT
          : { senderName: row.senderName || 'Unknown', senderEmail: row.senderEmail || '' }),
      })),
    });
  } catch (error) {
    return serverError('chat/messages', error);
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  try {
    const body = await readJsonObject(request);
    const conversationId = asId(body.conversationId);
    const message = asString(body.message, 5000);
    if (!conversationId || !message) throw new InputError('conversationId and a message of at most 5000 characters are required');

    const now = new Date();
    const newMessage = {
      id: randomUUID(),
      conversationId,
      senderId: null,
      senderKind: 'support_bot',
      message,
      messageType: 'text',
      isRead: false,
      createdAt: now,
    };
    await db.transaction(async (tx) => {
      const [result] = await tx
        .update(chatConversations)
        .set({ lastMessageAt: now, updatedAt: now })
        .where(eq(chatConversations.id, conversationId));
      if (result.affectedRows === 0) throw new InputError('Conversation not found', 404);
      await tx.insert(chatMessages).values(newMessage);
    });

    return NextResponse.json({ message: { ...newMessage, ...SUPPORT } });
  } catch (error) {
    return routeError('chat/messages', error, 'Internal server error');
  }
}
