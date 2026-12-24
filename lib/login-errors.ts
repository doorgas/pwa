/**
 * Reasons a sign-in can fail other than wrong credentials; shared by the server
 * and the login page. They name the kind of problem, never a host, user name or
 * driver message: anyone can see the login page.
 */
export const LOGIN_ERRORS = {
  tooManyAttempts: 'TooManyAttempts',
  notConfigured: 'DbNotConfigured',
  accessDenied: 'DbAccessDenied',
  unknownDatabase: 'DbUnknownDatabase',
  unreachable: 'DbUnreachable',
  encryption: 'DbEncryption',
  tooManyConnections: 'DbTooManyConnections',
  structure: 'DbStructure',
  unavailable: 'SignInUnavailable',
} as const;

const SERVER_PROBLEM = 'Sign-in is not working because of a server problem, not your password.';

const MESSAGES: Record<string, string> = {
  CredentialsSignin: 'Incorrect email or password.',
  [LOGIN_ERRORS.tooManyAttempts]: 'Too many sign-in attempts. Wait 15 minutes and try again.',
  [LOGIN_ERRORS.notConfigured]: `${SERVER_PROBLEM} The database settings are missing on the server: set DATABASE_URL, or DB_HOST, DB_USER, DB_PASS and DB_NAME. The server log names the missing ones.`,
  [LOGIN_ERRORS.accessDenied]: `${SERVER_PROBLEM} The database refused the server's login: check the user name and password (DB_USER and DB_PASS, or in DATABASE_URL), and that the database accepts remote connections.`,
  [LOGIN_ERRORS.unknownDatabase]: `${SERVER_PROBLEM} The database name (DB_NAME, or the last part of DATABASE_URL) does not exist, or this user may not use it.`,
  [LOGIN_ERRORS.unreachable]: `${SERVER_PROBLEM} The database server cannot be reached: check the host and port (DB_HOST and DB_PORT, or in DATABASE_URL), and that it accepts remote connections.`,
  [LOGIN_ERRORS.encryption]: `${SERVER_PROBLEM} The encrypted database connection failed: check DB_SSL.`,
  [LOGIN_ERRORS.tooManyConnections]: `${SERVER_PROBLEM} The database has too many open connections. Try again in a few minutes.`,
  [LOGIN_ERRORS.structure]: `${SERVER_PROBLEM} The admin_users table is missing or has different columns.`,
};

export const loginErrorMessage = (code: string) => MESSAGES[code] ?? `${SERVER_PROBLEM} Check the server log.`;
