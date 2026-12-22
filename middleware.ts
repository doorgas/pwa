import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';
import { SESSION_COOKIE_NAME, isAdminToken } from '@/lib/session-version';

/**
 * Route gate: everything except the sign-in page and NextAuth's own endpoints
 * needs an admin session. Paths are denied by default, so a new route is
 * protected without being listed here.
 *
 * This is the first line of defence only. Every API route handler also calls
 * requireAdmin() (lib/api-auth.ts), which re-checks the account in the database.
 */
async function hasAdminSession(request: NextRequest): Promise<boolean> {
  const secret = process.env.NEXTAUTH_SECRET;
  if (!secret) return false;
  try {
    return isAdminToken(await getToken({ req: request, secret, cookieName: SESSION_COOKIE_NAME }));
  } catch {
    // A malformed cookie is simply not a session.
    return false;
  }
}

export async function middleware(request: NextRequest) {
  // Normalise so `/API/...` or a trailing slash cannot dodge the rules below.
  const pathname = request.nextUrl.pathname.replace(/\/+$/, '') || '/';
  const lowerPath = pathname.toLowerCase();

  if (lowerPath === '/api' || lowerPath.startsWith('/api/')) {
    if (pathname.startsWith('/api/auth/') || (await hasAdminSession(request))) return NextResponse.next();
    return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
  }

  // "/" only decides in the browser whether to go to the dashboard or to the sign-in page;
  // "/login" and "/logout" must work whatever state the session is in.
  if (pathname === '/' || pathname === '/login' || pathname === '/logout') return NextResponse.next();

  if (await hasAdminSession(request)) return NextResponse.next();

  const loginUrl = new URL('/login', request.url);
  loginUrl.searchParams.set('callbackUrl', pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    // Every API request, whatever its path looks like.
    '/api/:path*',
    // Every page; only Next.js internals and files served from /public are skipped.
    '/((?!api/|_next/|favicon\\.ico$|robots\\.txt$|assets/|[^/]+\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest)$).*)',
  ],
};
