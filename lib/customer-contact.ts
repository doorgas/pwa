import { and, eq, ne } from 'drizzle-orm';
import { db } from '@/lib/db';
import { user } from '@/lib/schema';
import { InputError } from '@/lib/api-utils';

export interface Contact {
  /** undefined: not sent; '': sent empty */
  name?: string;
  phone?: string;
  email?: string;
  note?: string;
}

/** Name, phone, e-mail and note of a customer from a request body, checked for type, length and format. */
export function readContact(body: Record<string, unknown>): Contact {
  const text = (value: unknown, label: string, max: number) => {
    if (value === undefined) return undefined;
    if (value === null) return '';
    if (typeof value !== 'string' || value.trim().length > max) throw new InputError(`Invalid ${label}`);
    return value.trim();
  };
  const contact = {
    name: text(body.name, 'name', 255),
    phone: text(body.phone, 'phone number', 20),
    email: text(body.email, 'email', 255),
    note: text(body.notes, 'notes', 10_000),
  };
  if (contact.email && !isValidEmail(contact.email)) throw new InputError('Invalid email format');
  return contact;
}

export const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/**
 * Every customer needs an e-mail address in the database. Those who only have a
 * phone number get the same made-up address the storefront uses; nothing is
 * ever sent to it (see isDeliverableEmail in lib/email.ts).
 */
export const placeholderEmail = (phone: string) => `+${phone.replace(/\D/g, '')}@phone.placeholder`;

export async function assertContactIsFree(contact: Contact, exceptId = '') {
  const [byEmail, byPhone] = await Promise.all([
    contact.email
      ? db.select({ id: user.id }).from(user).where(and(eq(user.email, contact.email), ne(user.id, exceptId))).limit(1)
      : [],
    contact.phone
      ? db.select({ id: user.id }).from(user).where(and(eq(user.phone, contact.phone), ne(user.id, exceptId))).limit(1)
      : [],
  ]);
  if (byEmail.length > 0) throw new InputError('User with this email already exists');
  if (byPhone.length > 0) throw new InputError('User with this phone number already exists');
}
