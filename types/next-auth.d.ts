import "next-auth"
import "next-auth/jwt"

declare module "next-auth" {
  interface User {
    id: string
    /** Fingerprint of the password hash at sign-in, see lib/admin-user.ts. */
    passwordStamp?: string
  }

  interface Session {
    user: {
      id: string
      name?: string | null
      email?: string | null
      image?: string | null
    }
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string
    /** Always "admin" for this app's tokens. */
    scope?: string
    /** Session format version. */
    sv?: number
    /** Password fingerprint; a mismatch ends the session. */
    pw?: string
  }
}
