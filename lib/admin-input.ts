import { InputError, asString } from '@/lib/api-utils';

/** Shared checks for creating and editing admins and roles. */
export function adminEmail(value: unknown): string {
  const email = asString(value);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError('A valid email address is required');
  return email;
}

export function adminName(value: unknown): string {
  const name = asString(value);
  if (!name) throw new InputError('Name is required');
  return name;
}

export function adminPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8) throw new InputError('The password must have at least 8 characters');
  // bcrypt ignores everything after 72 bytes.
  if (Buffer.byteLength(value) > 72) throw new InputError('The password is too long (at most 72 bytes)');
  return value;
}

/** Role permissions are stored as a JSON list of permission ids. */
export function rolePermissions(value: unknown): string {
  let list = value;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      throw new InputError('Invalid permissions');
    }
  }
  if (!Array.isArray(list) || list.length > 200 || !list.every((id) => typeof id === 'string' && /^[a-z_]{1,64}$/.test(id))) {
    throw new InputError('Invalid permissions');
  }
  return JSON.stringify([...new Set(list)]);
}
