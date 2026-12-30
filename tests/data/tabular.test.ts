import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { TABULAR_SCHEMA_VERSION, decodeTable, encodeTable } from '@/data/tabular';

const sampleColumnsSchema = {
  id: z.string().min(1),
  count: z.number().int().min(0),
  label: z.string().nullable(),
};

describe('tabular codecs', () => {
  it('encodes and decodes a valid table round-trip without mutating input arrays', () => {
    const columns = ['id', 'count', 'label'];
    const rows = [
      ['alpha', 10, 'First'],
      ['beta', 0, null],
    ];
    const encoded = encodeTable('sample', columns, rows);
    expect(encoded.ok).toBe(true);
    if (!encoded.ok) {
      return;
    }
    expect(encoded.value.schemaVersion).toBe(TABULAR_SCHEMA_VERSION);
    expect(encoded.value.table).toBe('sample');
    expect(encoded.value.columns).toEqual(columns);
    expect(encoded.value.rows).toEqual(rows);
    expect(encoded.value.columns).not.toBe(columns);
    expect(encoded.value.rows).not.toBe(rows);
    expect(encoded.value.rows[0]).not.toBe(rows[0]);

    const decoded = decodeTable(encoded.value, 'sample', sampleColumnsSchema);
    expect(decoded).toEqual({
      ok: true,
      value: [
        { id: 'alpha', count: 10, label: 'First' },
        { id: 'beta', count: 0, label: null },
      ],
    });
  });

  it('decodes identically when columns are arbitrarily permuted', () => {
    const permuted = {
      schemaVersion: 1,
      table: 'sample',
      columns: ['label', 'id', 'count'],
      rows: [
        ['First', 'alpha', 10],
        [null, 'beta', 0],
      ],
    };
    const decoded = decodeTable(permuted, 'sample', sampleColumnsSchema);
    expect(decoded).toEqual({
      ok: true,
      value: [
        { id: 'alpha', count: 10, label: 'First' },
        { id: 'beta', count: 0, label: null },
      ],
    });
  });

  it('rejects blank table names, duplicate columns, forbidden columns, and ragged rows on encode', () => {
    const blankTable = encodeTable('   ', ['id'], [['a']]);
    expect(blankTable.ok).toBe(false);

    const emptyColumn = encodeTable('sample', ['id', ''], [['a', 1]]);
    expect(emptyColumn.ok).toBe(false);

    const duplicate = encodeTable('sample', ['id', 'id'], [['a', 'b']]);
    expect(duplicate.ok).toBe(false);

    for (const forbidden of ['__proto__', 'constructor', 'prototype']) {
      const result = encodeTable('sample', ['id', forbidden], [['a', 1]]);
      expect(result.ok).toBe(false);
    }

    const ragged = encodeTable('sample', ['id', 'count'], [['a']]);
    expect(ragged.ok).toBe(false);
  });

  it('rejects malformed envelopes, wrong schemaVersion, and wrong table name', () => {
    const cases: unknown[] = [
      null,
      'invalid',
      [],
      { schemaVersion: 2, table: 'sample', columns: ['id', 'count', 'label'], rows: [] },
      { schemaVersion: 1, table: 'other', columns: ['id', 'count', 'label'], rows: [] },
      {
        schemaVersion: 1,
        table: 'sample',
        columns: ['id', 'count', 'label'],
        rows: [],
        extra: true,
      },
      JSON.parse(
        '{"__proto__":{"polluted":true},"schemaVersion":1,"table":"sample","columns":["id","count","label"],"rows":[]}',
      ),
    ];
    for (const raw of cases) {
      const result = decodeTable(raw, 'sample', sampleColumnsSchema);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message).not.toMatch(/zod|stack|invalid_type/i);
      }
    }
  });

  it('rejects duplicate, missing, extra, empty, and prototype-polluting columns on decode', () => {
    const invalidColumnSets = [
      ['id', 'id', 'label'],
      ['id', 'count'],
      ['id', 'count', 'label', 'extra'],
      ['id', 'count', 'other'],
      ['id', 'count', ''],
      ['id', 'count', '__proto__'],
      ['id', 'count', 'constructor'],
      ['id', 'count', 'prototype'],
    ];
    for (const columns of invalidColumnSets) {
      const result = decodeTable(
        {
          schemaVersion: 1,
          table: 'sample',
          columns,
          rows: [],
        },
        'sample',
        sampleColumnsSchema,
      );
      expect(result.ok).toBe(false);
    }
  });

  it('rejects ragged rows and schema-invalid cell values with calm messages', () => {
    const ragged = decodeTable(
      {
        schemaVersion: 1,
        table: 'sample',
        columns: ['id', 'count', 'label'],
        rows: [['alpha', 1]],
      },
      'sample',
      sampleColumnsSchema,
    );
    expect(ragged.ok).toBe(false);

    const badCell = decodeTable(
      {
        schemaVersion: 1,
        table: 'sample',
        columns: ['id', 'count', 'label'],
        rows: [['alpha', -5, 'ok']],
      },
      'sample',
      sampleColumnsSchema,
    );
    expect(badCell.ok).toBe(false);
    if (!badCell.ok) {
      expect(badCell.message).not.toMatch(/zod|stack|too_small/i);
    }

    const nanCell = decodeTable(
      {
        schemaVersion: 1,
        table: 'sample',
        columns: ['id', 'count', 'label'],
        rows: [['alpha', Number.NaN, 'ok']],
      },
      'sample',
      sampleColumnsSchema,
    );
    expect(nanCell.ok).toBe(false);

    const toStringColumn = decodeTable(
      {
        schemaVersion: 1,
        table: 'sample',
        columns: ['id', 'count', 'toString'],
        rows: [['alpha', 1, 'ok']],
      },
      'sample',
      sampleColumnsSchema,
    );
    expect(toStringColumn.ok).toBe(false);
  });

  it('rejects non-plain objects and prototype-inherited envelopes on decode', () => {
    const inheritedEnvelope: unknown = Object.create({
      schemaVersion: 1,
      table: 'sample',
      columns: ['id', 'count', 'label'],
      rows: [['alpha', 1, 'ok']],
    });
    expect(decodeTable(inheritedEnvelope, 'sample', sampleColumnsSchema).ok).toBe(false);

    class FakeTableEnvelope {
      schemaVersion = 1;
      table = 'sample';
      columns = ['id', 'count', 'label'];
      rows = [['alpha', 1, 'ok']];
    }
    expect(decodeTable(new FakeTableEnvelope(), 'sample', sampleColumnsSchema).ok).toBe(false);

    const dateEnvelope = Object.assign(new Date(), {
      schemaVersion: 1,
      table: 'sample',
      columns: ['id', 'count', 'label'],
      rows: [['alpha', 1, 'ok']],
    });
    expect(decodeTable(dateEnvelope, 'sample', sampleColumnsSchema).ok).toBe(false);
  });
});
