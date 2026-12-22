import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcrypt";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { adminUsers } from "@/lib/schema";
import { forgetAdminUser, getAdminUser, passwordStamp, type AdminUser } from "@/lib/admin-user";
import { consumeLoginBudget } from "@/lib/login-budget";
import { describeDbProblem } from "@/lib/db-problem";
import { LOGIN_ERRORS } from "@/lib/login-errors";
import { getClientIp, rateLimit, rateLimitByIp } from "@/lib/rate-limit";
import { ADMIN_SCOPE, ADMIN_SESSION_VERSION, SESSION_COOKIE_NAME, isAdminToken } from "@/lib/session-version";

const FIFTEEN_MINUTES = 15 * 60 * 1000;

// Compared against when the e-mail is unknown, so that response times do not
// reveal which addresses belong to an admin. Cost 10, like the real hashes.
const DUMMY_HASH = bcrypt.hashSync("no-such-admin", 10);

/**
 * The shared attempt counter. If it cannot be used, nobody should be locked out
 * of the panel for it: count in this instance's memory instead.
 */
async function withinBudget(key: string): Promise<boolean> {
  try {
    return await consumeLoginBudget(key, 30, FIFTEEN_MINUTES);
  } catch (error) {
    console.error("[auth] sign-in counter unavailable, counting in memory:", error);
    return rateLimit(`admin-login:${key}`, 30, FIFTEEN_MINUTES).ok;
  }
}

export const authOptions: NextAuthOptions = {
  secret: process.env.NEXTAUTH_SECRET,
  session: {
    strategy: "jwt",
    maxAge: 24 * 60 * 60, // 24 hours
  },
  cookies: {
    sessionToken: {
      name: SESSION_COOKIE_NAME,
      options: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.NODE_ENV === "production",
      },
    },
  },
  pages: {
    signIn: "/login",
  },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, req) {
        const email = typeof credentials?.email === "string" ? credentials.email.trim() : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!email || !password || email.length > 255 || password.length > 200) return null;

        // The limits are checked before the account is looked up, so telling the
        // visitor about them does not reveal which addresses belong to an admin.
        // Per client first (cheap, in memory), then across all instances.
        if (!rateLimitByIp({ headers: req?.headers }, "admin-login", 20, FIFTEEN_MINUTES).ok) {
          throw new Error(LOGIN_ERRORS.tooManyAttempts);
        }
        const ip = getClientIp({ headers: req?.headers });
        if (
          (ip !== "unknown" && !(await withinBudget(`ip:${ip}`))) ||
          !(await withinBudget(`email:${email.toLowerCase()}`))
        ) {
          throw new Error(LOGIN_ERRORS.tooManyAttempts);
        }

        try {
          const [admin] = await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);
          const isValid = await bcrypt.compare(password, admin?.password || DUMMY_HASH);
          if (!admin || !isValid) return null;

          // A cached copy may still hold the previous password and would end the new session at once.
          forgetAdminUser(admin.id);

          return {
            id: admin.id,
            name: admin.name,
            email: admin.email,
            passwordStamp: passwordStamp(admin.password),
          };
        } catch (error) {
          // Not the visitor's fault: do not claim that the password is wrong.
          console.error("[auth] sign-in failed:", error);
          throw new Error(describeDbProblem(error));
        }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.scope = ADMIN_SCOPE;
        token.sv = ADMIN_SESSION_VERSION;
        token.pw = user.passwordStamp;
        return token;
      }

      // Throwing makes NextAuth drop the session cookie.
      if (!isAdminToken(token)) throw new Error("Not an admin session.");

      let admin: AdminUser | null;
      try {
        admin = await getAdminUser(token.id);
      } catch (error) {
        // Database unreachable: keep the cookie. requireAdmin() still refuses the request.
        console.error("[auth] could not re-check the admin:", error);
        return token;
      }
      // Deleted admins, and everyone signed in with an old password, lose access.
      if (!admin || admin.passwordStamp !== token.pw) throw new Error("Admin session is no longer valid.");

      token.email = admin.email;
      token.name = admin.name;
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id;
        session.user.email = token.email ?? null;
        session.user.name = token.name ?? null;
      }
      return session;
    },
    async redirect({ url, baseUrl }) {
      // Only ever redirect within this site.
      try {
        const target = new URL(url, baseUrl);
        if (target.origin !== new URL(baseUrl).origin || target.pathname === "/login") return `${baseUrl}/`;
        return target.toString();
      } catch {
        return `${baseUrl}/`;
      }
    },
  },
  logger: {
    error(code, metadata) {
      // An expired or revoked session is an everyday event, not an error.
      if (code === "JWT_SESSION_ERROR") return;
      console.error("NextAuth Error:", code, metadata);
    },
    warn(code) {
      console.warn("NextAuth Warning:", code);
    },
    debug() {},
  },
};
