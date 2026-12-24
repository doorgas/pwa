/**
 * Where the MySQL connection settings come from.
 *
 * Either the separate variables DB_HOST, DB_PORT, DB_USER, DB_PASS (or
 * DB_PASSWORD), DB_NAME and DB_SSL, or a single DATABASE_URL such as
 * mysql://user:password@host:3306/database, which is what hosting panels hand
 * out. A separate variable always wins over the same field in the URL, so
 * DB_HOST can replace a URL's 127.0.0.1 when the app runs on another server.
 *
 * No imports: drizzle.config.ts loads this file outside the Next.js build.
 */
export interface DbConnectionSettings {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  /** "true" verifies the server certificate, "no-verify" only encrypts, "" is a plain connection. */
  ssl: 'true' | 'no-verify' | '';
  /** Variable names that are missing or empty; never values. */
  missing: string[];
  /** Set when DATABASE_URL is present but cannot be read. */
  urlProblem?: string;
  /** Things that look like a mistake in the settings; never values. */
  hints: string[];
}

function clampInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, min), max) : fallback;
}

function sslMode(value: string | undefined): DbConnectionSettings['ssl'] | undefined {
  const mode = (value ?? '').trim().toLowerCase();
  if (mode === 'true' || mode === '1' || mode === 'require' || mode === 'required' || mode === 'verify-full') return 'true';
  if (mode === 'no-verify' || mode === 'verify-ca') return 'no-verify';
  if (mode === '' || mode === 'false' || mode === '0' || mode === 'disable' || mode === 'disabled') return mode === '' ? undefined : '';
  return undefined;
}

interface UrlFields {
  host?: string;
  port?: string;
  user?: string;
  password?: string;
  database?: string;
  ssl?: DbConnectionSettings['ssl'];
}

const KNOWN_URL_PARAMS = new Set(['ssl', 'sslmode', 'ssl-mode']);

function parseDatabaseUrl(raw: string): { fields: UrlFields; problem?: string; hints: string[] } {
  const hints: string[] = [];
  const trimmed = raw.trim();

  // The user:password part runs up to the last "@". Characters with a meaning in
  // a URL break the parse or cut the password short; say which one to escape.
  const schemeEnd = trimmed.indexOf('://');
  const at = trimmed.lastIndexOf('@');
  if (schemeEnd !== -1 && at > schemeEnd) {
    const userinfo = trimmed.slice(schemeEnd + 3, at);
    for (const [char, escaped] of [['#', '%23'], ['?', '%3F'], ['/', '%2F']] as const) {
      if (userinfo.includes(char)) {
        hints.push(`DATABASE_URL has "${char}" in the user:password part; inside the password it must be written as ${escaped}.`);
      }
    }
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { fields: {}, problem: 'DATABASE_URL is not a valid URL (expected mysql://user:password@host:3306/database)', hints };
  }
  if (url.protocol !== 'mysql:' && url.protocol !== 'mysql2:' && url.protocol !== 'mariadb:') {
    return { fields: {}, problem: `DATABASE_URL starts with "${url.protocol}//" but a MySQL URL starts with mysql://`, hints };
  }
  const decode = (part: string) => {
    try {
      return decodeURIComponent(part);
    } catch {
      hints.push('DATABASE_URL has a "%" that is not a valid escape; a "%" inside the password must be written as %25.');
      return part;
    }
  };
  const query = url.searchParams;
  const unknownParams = [...query.keys()].filter((key) => !KNOWN_URL_PARAMS.has(key.toLowerCase()));
  if (unknownParams.length > 0) {
    hints.push(
      `DATABASE_URL has a query part (?${unknownParams.join(', ')}) this app does not use; only ssl / sslmode are read.`
    );
  }
  return {
    hints,
    fields: {
      host: url.hostname || undefined,
      port: url.port || undefined,
      user: url.username ? decode(url.username) : undefined,
      password: url.password ? decode(url.password) : undefined,
      database: url.pathname.replace(/^\/+/, '').split('/')[0] || undefined,
      ssl: sslMode(query.get('ssl') ?? query.get('sslmode') ?? query.get('ssl-mode') ?? undefined),
    },
  };
}

export function dbConnectionSettings(env: NodeJS.ProcessEnv = process.env): DbConnectionSettings {
  const own = (name: string) => {
    const value = env[name];
    return value && value.trim() ? value : undefined;
  };

  const rawUrl = own('DATABASE_URL');
  const parsed = rawUrl ? parseDatabaseUrl(rawUrl) : { fields: {} as UrlFields, hints: [] as string[] };
  const hints = [...parsed.hints];

  const host = own('DB_HOST') ?? parsed.fields.host;
  const user = own('DB_USER') ?? parsed.fields.user;
  const ownPassword = env.DB_PASS || env.DB_PASSWORD || '';
  const password = ownPassword || parsed.fields.password || '';

  if (ownPassword && parsed.fields.password && ownPassword !== parsed.fields.password) {
    hints.push(
      `${env.DB_PASS ? 'DB_PASS' : 'DB_PASSWORD'} and the password inside DATABASE_URL differ; ` +
        `${env.DB_PASS ? 'DB_PASS' : 'DB_PASSWORD'} is used. Remove the stale one.`
    );
  }
  if (password && password !== password.trim()) {
    hints.push('The database password starts or ends with whitespace; remove it unless it is part of the password.');
  }
  if (/^(["'`])[\s\S]*\1$/.test(password.trim()) && password.trim().length >= 2) {
    hints.push('The database password is wrapped in quotes; remove them unless they are part of the password.');
  }
  const urlHost = parsed.fields.host;
  if (host && urlHost && host !== urlHost && own('DB_HOST')) {
    hints.push(`DB_HOST overrides the host inside DATABASE_URL (${urlHost}); DB_HOST is used.`);
  }
  const database = own('DB_NAME') ?? parsed.fields.database;
  const ssl = sslMode(own('DB_SSL')) ?? parsed.fields.ssl ?? '';

  const missing: string[] = [];
  if (!host) missing.push('DB_HOST');
  if (!user) missing.push('DB_USER');
  if (!password.trim()) missing.push('DB_PASS (or DB_PASSWORD)');
  if (!database) missing.push('DB_NAME');

  return {
    host: host ?? 'localhost',
    port: clampInt(own('DB_PORT') ?? parsed.fields.port, 3306, 1, 65535),
    user: user ?? '',
    password,
    database: database ?? '',
    ssl,
    missing,
    urlProblem: parsed.problem,
    hints,
  };
}
