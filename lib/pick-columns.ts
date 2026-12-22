import { getTableColumns, type Column } from 'drizzle-orm';
import type { MySqlTable } from 'drizzle-orm/mysql-core';
import { InputError } from '@/lib/api-utils';

/**
 * Build the values of an UPDATE from a request body.
 *
 * Passing a request body straight to `.set()` lets the caller write any column
 * (id, password, timestamps, ...). Here only the columns named by the route are
 * taken, and each value is checked against the column's type.
 */
export function pickColumns<T extends MySqlTable, K extends keyof T['$inferInsert'] & string>(
  table: T,
  body: Record<string, unknown>,
  allowed: readonly K[]
): Partial<Pick<T['$inferInsert'], K>> {
  const columns = getTableColumns(table) as Record<string, Column>;
  const values: Record<string, unknown> = {};
  for (const key of allowed) {
    if (body[key] === undefined) continue;
    values[key] = checkValue(key, columns[key], body[key]);
  }
  return values as Partial<Pick<T['$inferInsert'], K>>;
}

function checkValue(key: string, column: Column, value: unknown): unknown {
  const invalid = () => new InputError(`Invalid value for ${key}`);
  const numeric = /Decimal|Int|Float|Double|Real/.test(column.columnType);

  // Forms send '' for a number that was left empty.
  if (value === null || (value === '' && (numeric || column.columnType.includes('Date')))) {
    if (!column.notNull) return null;
    throw new InputError(`${key} is required`);
  }

  if (numeric) {
    const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    if (!Number.isFinite(parsed) || Math.abs(parsed) > 1e10) throw invalid();
    if (!column.columnType.includes('Decimal')) {
      if (!Number.isInteger(parsed) || Math.abs(parsed) > 2147483647) throw invalid();
      return parsed;
    }
    return String(parsed);
  }
  if (column.columnType.includes('Boolean')) {
    if (typeof value === 'boolean') return value;
    if (value === 0 || value === 1) return value === 1;
    throw invalid();
  }
  if (column.columnType.includes('Date')) {
    const date = typeof value === 'string' || typeof value === 'number' ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) throw invalid();
    return date;
  }
  if (column.columnType.includes('Json')) return value;

  if (typeof value !== 'string') throw invalid();
  const maxLength = (column as unknown as { length?: number }).length ?? 65535;
  if (Buffer.byteLength(value) > 65535 || value.length > maxLength) throw new InputError(`${key} is too long`);
  return value;
}
