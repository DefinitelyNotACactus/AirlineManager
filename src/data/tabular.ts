import { z } from 'zod';
import { FORBIDDEN_RECORD_KEYS } from '@/engine';

export const TABULAR_SCHEMA_VERSION = 1;

export interface TabularFile {
  readonly schemaVersion: typeof TABULAR_SCHEMA_VERSION;
  readonly table: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly unknown[])[];
}

export type DataResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isForbiddenColumn(name: string): boolean {
  return FORBIDDEN_RECORD_KEYS.includes(name);
}

function validateColumns(columns: readonly string[]): DataResult<readonly string[]> {
  const seen = new Set<string>();
  for (const column of columns) {
    if (column.length === 0 || isForbiddenColumn(column)) {
      return { ok: false, message: 'World data table contains an invalid column name.' };
    }
    if (seen.has(column)) {
      return { ok: false, message: 'World data table contains duplicate column names.' };
    }
    seen.add(column);
  }
  return { ok: true, value: columns };
}

export function encodeTable(
  table: string,
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
): DataResult<TabularFile> {
  if (table.trim().length === 0) {
    return { ok: false, message: 'World data table name is missing.' };
  }
  const columnsResult = validateColumns(columns);
  if (!columnsResult.ok) {
    return columnsResult;
  }
  const expectedLength = columns.length;
  const copiedRows: (readonly unknown[])[] = [];
  for (const row of rows) {
    if (row.length !== expectedLength) {
      return { ok: false, message: 'World data table row does not match column count.' };
    }
    copiedRows.push([...row]);
  }
  return {
    ok: true,
    value: {
      schemaVersion: TABULAR_SCHEMA_VERSION,
      table,
      columns: [...columns],
      rows: copiedRows,
    },
  };
}

export function decodeTable<TColumns extends Record<string, z.ZodType>>(
  raw: unknown,
  table: string,
  columnsSchema: TColumns,
): DataResult<readonly z.infer<ReturnType<typeof z.strictObject<TColumns>>>[]> {
  if (!isPlainRecord(raw)) {
    return { ok: false, message: 'World data table header is invalid.' };
  }
  const envelopeSchema = z.strictObject({
    schemaVersion: z.literal(TABULAR_SCHEMA_VERSION),
    table: z.literal(table),
    columns: z.array(z.string()),
    rows: z.array(z.array(z.unknown())),
  });
  const envelopeResult = envelopeSchema.safeParse(raw);
  if (!envelopeResult.success) {
    return { ok: false, message: 'World data table header is invalid.' };
  }
  const { columns, rows } = envelopeResult.data;
  const columnsCheck = validateColumns(columns);
  if (!columnsCheck.ok) {
    return columnsCheck;
  }
  const expectedColumns = Object.keys(columnsSchema);
  const expectedSet = new Set(expectedColumns);
  const actualSet = new Set(columns);
  if (actualSet.size !== expectedSet.size) {
    return { ok: false, message: 'World data table columns do not match the expected format.' };
  }
  for (const column of columns) {
    if (!expectedSet.has(column)) {
      return { ok: false, message: 'World data table contains an unexpected column.' };
    }
  }
  const rowSchema = z.strictObject(columnsSchema);
  const decodedRows: z.infer<typeof rowSchema>[] = [];
  for (const row of rows) {
    if (row.length !== columns.length) {
      return { ok: false, message: 'World data table row does not match column count.' };
    }
    const entries: [string, unknown][] = [];
    for (let index = 0; index < columns.length; index += 1) {
      const columnName = columns[index];
      if (columnName === undefined) {
        return { ok: false, message: 'World data table contains an invalid column name.' };
      }
      entries.push([columnName, row[index]]);
    }
    const rowResult = rowSchema.safeParse(Object.fromEntries(entries));
    if (!rowResult.success) {
      return { ok: false, message: 'World data table contains invalid entries.' };
    }
    decodedRows.push(rowResult.data);
  }
  return { ok: true, value: decodedRows };
}
