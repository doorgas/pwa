import { getTableColumns } from 'drizzle-orm';
import { user } from '@/lib/schema';

// Everything about a customer that a screen may need; one-time codes never leave the server.
const { otp: _otp, otpExpiry: _otpExpiry, ...safeUserColumns } = getTableColumns(user);
export { safeUserColumns };
