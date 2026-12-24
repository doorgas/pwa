import { dbConnectionSettings } from '@/lib/db-config';
import { LOGIN_ERRORS } from '@/lib/login-errors';

/** Error codes of the whole `cause` chain, outermost first. */
function errorCodes(error: unknown, depth = 0): string[] {
  if (typeof error !== 'object' || error === null || depth > 5) return [];
  const { code, cause } = error as { code?: unknown; cause?: unknown };
  return [...(typeof code === 'string' ? [code] : []), ...errorCodes(cause, depth + 1)];
}

/** Sort a failed query into one of the reasons the login page can explain. */
export function describeDbProblem(error: unknown): string {
  // Whether the settings came from separate variables or DATABASE_URL does not matter here.
  if (dbConnectionSettings().missing.length > 0) return LOGIN_ERRORS.notConfigured;
  const codes = errorCodes(error);
  const has = (pattern: RegExp) => codes.some((code) => pattern.test(code));

  // ER_DBACCESS_DENIED_ERROR: the account is fine, but not for this database
  if (has(/^ER_(BAD_DB_ERROR|DBACCESS_DENIED_ERROR)$/)) return LOGIN_ERRORS.unknownDatabase;
  if (has(/^ER_(ACCESS_DENIED|HOST_NOT_PRIVILEGED|HOST_IS_BLOCKED|ACCOUNT_HAS_BEEN_LOCKED|MUST_CHANGE_PASSWORD)|^AUTH_SWITCH|^ER_NOT_SUPPORTED_AUTH_MODE$/)) {
    return LOGIN_ERRORS.accessDenied;
  }
  if (has(/^ER_(CON_COUNT_ERROR|TOO_MANY_USER_CONNECTIONS|USER_LIMIT_REACHED)$/)) return LOGIN_ERRORS.tooManyConnections;
  if (has(/^ER_(NO_SUCH_TABLE|BAD_FIELD_ERROR|TABLEACCESS_DENIED_ERROR)$/)) return LOGIN_ERRORS.structure;
  if (has(/SSL|TLS|CERT|PUBLIC_KEY|SELF_SIGNED|ER_SECURE_TRANSPORT_REQUIRED/)) return LOGIN_ERRORS.encryption;
  if (has(/^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ECONNRESET|PROTOCOL_CONNECTION_LOST)$/)) {
    return LOGIN_ERRORS.unreachable;
  }
  return LOGIN_ERRORS.unavailable;
}
