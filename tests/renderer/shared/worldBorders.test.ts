import { describe, expect, it } from 'vitest';
import {
  decodeBorderSegmentsFromTopology,
  DEGENERATE_SEGMENT_EPSILON,
  getWorldBorders,
} from '@/renderer/shared/worldBorders';

describe('worldBorders', () => {
  it('decodes world-atlas countries-110m into unit-sphere segments without antimeridian streaks', () => {
    const borders = getWorldBorders();
    expect(borders.polylines.length).toBeGreaterThan(100);
    expect(borders.segmentCount).toBeGreaterThan(5_000);
    expect(borders.segmentPositions.length).toBe(borders.segmentCount * 6);

    let maxChord = 0;
    for (let i = 0; i < borders.segmentCount; i += 1) {
      const offset = i * 6;
      const ax = borders.segmentPositions[offset] ?? 0;
      const ay = borders.segmentPositions[offset + 1] ?? 0;
      const az = borders.segmentPositions[offset + 2] ?? 0;
      const bx = borders.segmentPositions[offset + 3] ?? 0;
      const by = borders.segmentPositions[offset + 4] ?? 0;
      const bz = borders.segmentPositions[offset + 5] ?? 0;

      const lenA = Math.hypot(ax, ay, az);
      const lenB = Math.hypot(bx, by, bz);
      expect(Math.abs(lenA - 1)).toBeLessThan(1e-5);
      expect(Math.abs(lenB - 1)).toBeLessThan(1e-5);

      const chord = Math.hypot(bx - ax, by - ay, bz - az);
      expect(chord).toBeGreaterThan(DEGENERATE_SEGMENT_EPSILON);
      if (chord > maxChord) {
        maxChord = chord;
      }
    }

    expect(maxChord).toBeLessThan(0.2);
    expect(getWorldBorders()).toBe(borders);
  });

  it('wraps antimeridian-crossing arcs smoothly and skips degenerate seam duplicates', () => {
    const crossing = decodeBorderSegmentsFromTopology({
      type: 'Topology',
      arcs: [
        [
          [179, 0],
          [-179, 0],
        ],
      ],
      objects: {
        countries: {
          type: 'GeometryCollection',
          geometries: [
            {
              type: 'LineString',
              arcs: [0],
              id: 'seam',
            },
          ],
        },
      },
    });

    expect(crossing).not.toBeNull();
    expect(crossing?.segmentCount).toBe(1);
    const pos = crossing?.segmentPositions ?? new Float32Array(0);
    const chord = Math.hypot(
      (pos[3] ?? 0) - (pos[0] ?? 0),
      (pos[4] ?? 0) - (pos[1] ?? 0),
      (pos[5] ?? 0) - (pos[2] ?? 0),
    );
    expect(chord).toBeCloseTo(2 * Math.sin(Math.PI / 180), 4);

    const degenerate = decodeBorderSegmentsFromTopology({
      type: 'Topology',
      arcs: [
        [
          [180, 0],
          [-180, 0],
        ],
      ],
      objects: {
        countries: {
          type: 'LineString',
          arcs: [0],
        },
      },
    });

    expect(degenerate).not.toBeNull();
    expect(degenerate?.segmentCount).toBe(0);
  });

  it('decodes quantized topologies with transform and mixed geometry types', () => {
    const result = decodeBorderSegmentsFromTopology({
      type: 'Topology',
      transform: {
        scale: [1, 1],
        translate: [0, 0],
      },
      arcs: [
        [
          [0, 0],
          [10, 0],
          [0, 10],
          [-10, -10],
        ],
      ],
      objects: {
        countries: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'Polygon', arcs: [[0]], id: 1 },
            { type: 'MultiPolygon', arcs: [[[0]]], id: '2' },
            { type: 'MultiLineString', arcs: [[0]] },
            { type: 'Point', coordinates: [1, 2] },
            { type: 'MultiPoint', coordinates: [[1, 2]] },
          ],
        },
      },
    });

    expect(result).not.toBeNull();
    expect(result?.segmentCount).toBeGreaterThan(0);
  });

  it('returns null for malformed TopoJSON payloads without throwing', () => {
    const invalidInputs: readonly unknown[] = [
      null,
      undefined,
      42,
      [],
      {},
      { type: 'FeatureCollection', arcs: [], objects: {} },
      {
        type: 'Topology',
        arcs: 'bad',
        objects: { countries: { type: 'Point', coordinates: [0, 0] } },
      },
      {
        type: 'Topology',
        arcs: [[[0, Number.NaN]]],
        objects: { countries: { type: 'LineString', arcs: [0] } },
      },
      {
        type: 'Topology',
        arcs: [
          [
            [0, 0],
            [1, 1],
          ],
        ],
        transform: { scale: [1], translate: [0, 0] },
        objects: { countries: { type: 'LineString', arcs: [0] } },
      },
      {
        type: 'Topology',
        arcs: [
          [
            [0, 0],
            [1, 1],
          ],
        ],
        objects: {},
      },
      {
        type: 'Topology',
        arcs: [
          [
            [0, 0],
            [1, 1],
          ],
        ],
        objects: { countries: { type: 'LineString', arcs: [5] } },
      },
      {
        type: 'Topology',
        arcs: [
          [
            [0, 0],
            [1, 1],
          ],
        ],
        objects: { countries: { type: 'LineString', arcs: [0], id: {} } },
      },
      {
        type: 'Topology',
        arcs: [
          [
            [0, 0],
            [1, 1],
          ],
        ],
        objects: { countries: { type: 'UnknownShape', arcs: [0] } },
      },
    ];

    for (const input of invalidInputs) {
      expect(decodeBorderSegmentsFromTopology(input)).toBeNull();
    }
  });

  it('handles empty collections and reversed negative arc indices while rejecting out-of-bounds negative indices', () => {
    const empty = decodeBorderSegmentsFromTopology({
      type: 'Topology',
      arcs: [],
      objects: {
        countries: {
          type: 'GeometryCollection',
          geometries: [],
        },
      },
    });
    expect(empty).not.toBeNull();
    expect(empty?.segmentCount).toBe(0);
    expect(empty?.polylines).toHaveLength(0);

    const reversed = decodeBorderSegmentsFromTopology({
      type: 'Topology',
      arcs: [
        [
          [0, 0],
          [10, 0],
        ],
      ],
      objects: {
        countries: {
          type: 'LineString',
          arcs: [-1],
        },
      },
    });
    expect(reversed).not.toBeNull();
    expect(reversed?.segmentCount).toBe(1);

    const badNegative = decodeBorderSegmentsFromTopology({
      type: 'Topology',
      arcs: [
        [
          [0, 0],
          [10, 0],
        ],
      ],
      objects: {
        countries: {
          type: 'LineString',
          arcs: [-2],
        },
      },
    });
    expect(badNegative).toBeNull();
  });
});
