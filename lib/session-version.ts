/**
 * Marks a session token as one of the admin panel's own.
 *
 * The storefront uses the same auth library. If both deployments ever share a
 * NEXTAUTH_SECRET, a customer's token would decrypt here too, so a token only
 * counts as an admin session when it carries this scope. Raise the version to
 * invalidate every admin session issued so far.
 *
 * This file must stay free of imports: the middleware runs on the Edge runtime.
 */
export const ADMIN_SCOPE = 'admin';
export const ADMIN_SESSION_VERSION = 1;

export const SESSION_COOKIE_NAME =
  process.env.NODE_ENV === 'production' ? '__Secure-next-auth.session-token' : 'next-auth.session-token';

export function isAdminToken(token: { id?: unknown; scope?: unknown; sv?: unknown } | null | undefined): boolean {
  return (
    !!token &&
    typeof token.id === 'string' &&
    token.id !== '' &&
    token.scope === ADMIN_SCOPE &&
    token.sv === ADMIN_SESSION_VERSION
  );
}
