import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import * as schema from './schema'; // ✅ ensure this imports all table definitions

// The password is read from DB_PASS, or from DB_PASSWORD when only that is set,
// since hosting dashboards and the storefront use either name.
const dbPassword = process.env.DB_PASS || process.env.DB_PASSWORD || '';

// Name the variables that are missing or empty, so a deployment with a mistyped
// or unset variable can be fixed from the log alone. Values are never logged.
const missingDbVars = ['DB_HOST', 'DB_USER', 'DB_NAME'].filter((name) => !process.env[name]?.trim());
if (!dbPassword.trim()) missingDbVars.push('DB_PASS (or DB_PASSWORD)');
if (missingDbVars.length > 0) {
  console.warn(
    `Database environment variables not configured: ${missingDbVars.join(', ')} ${missingDbVars.length === 1 ? 'is' : 'are'} missing or empty. ` +
      'Set them in the deployment environment and redeploy; the database cannot be used until then.'
  );
}

function intFromEnv(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, min), max) : fallback;
}

/**
 * DB_SSL=true      encrypt the connection and verify the server certificate
 * DB_SSL=no-verify encrypt only (for servers with a self-signed certificate)
 * unset / other    plain connection (unchanged default)
 */
function sslFromEnv(): mysql.PoolOptions['ssl'] {
  const mode = (process.env.DB_SSL ?? '').trim().toLowerCase();
  if (mode === 'true' || mode === '1' || mode === 'require') return { rejectUnauthorized: true };
  if (mode === 'no-verify') return { rejectUnauthorized: false };
  return undefined;
}

function createPool(): mysql.Pool {
  // Connections one server instance may open. The database is shared with the
  // storefront, so keep this small; raise DB_POOL_SIZE on a single long-running server.
  const connectionLimit = intFromEnv('DB_POOL_SIZE', 5, 1, 100);

  return mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || '',
    password: dbPassword,
    database: process.env.DB_NAME || '',
    port: intFromEnv('DB_PORT', 3306, 1, 65535),
    ssl: sslFromEnv(),
    // MySQL 8 accounts (caching_sha2_password) log in over a plain connection by
    // fetching the server's public key. mysql2 3.27 refuses that unless told
    // otherwise, which would stop the app from connecting. Someone able to alter
    // traffic between app and database could abuse it: set DB_SSL when they are
    // not on the same machine or private network. With TLS this is not used.
    allowPublicKeyRetrieval: sslFromEnv() === undefined,
    waitForConnections: true,
    connectionLimit,
    // Idle connections are only closed when maxIdle is below connectionLimit.
    maxIdle: Math.max(1, Math.min(2, connectionLimit - 1)),
    idleTimeout: 60_000,
    connectTimeout: 10_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    // SECURITY: with the mysql2 default (false) a JSON object that reaches a
    // query parameter is expanded into `key` = value SQL, so a request body
    // like {"status": {"total_amount": "0"}} would rewrite other columns or
    // match every row. With true, objects are bound as a plain string.
    stringifyObjects: true,
  });
}

// One pool per server instance. Without the global, every hot reload in
// development (and every re-evaluation of this module) would open a new pool
// and leak the old connections.
const globalForDb = globalThis as unknown as { __adminDbPool?: mysql.Pool };
const pool = globalForDb.__adminDbPool ?? createPool();
globalForDb.__adminDbPool = pool;

export const db = drizzle(pool, { schema, mode: "default" });
