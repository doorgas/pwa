/**
 * Build CSV text. Quotes are doubled, and a cell that a spreadsheet would run
 * as a formula (a customer could name themselves `=HYPERLINK(...)`) is prefixed
 * with an apostrophe so that it is shown as text.
 */
export function toCsv(rows: Record<string, unknown>[]): string {
  const headers = Object.keys(rows[0] ?? {});
  const cell = (value: unknown) => {
    let text = value === null || value === undefined ? '' : String(value);
    const isNumber = /^-?\d+(\.\d+)?$/.test(text);
    if (!isNumber && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return [headers.join(','), ...rows.map((row) => headers.map((header) => cell(row[header])).join(','))].join('\n');
}
