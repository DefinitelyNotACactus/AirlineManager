import { mesh } from 'topojson-client';
import countriesAtlas from 'world-atlas/countries-110m.json';
import { latLonToUnitVec3 } from '@/renderer/math/spherical';
import type { LatLon } from '@/renderer/types';

export const DEGENERATE_SEGMENT_EPSILON = 1e-6;

const DEGENERATE_SEGMENT_EPSILON_SQ = DEGENERATE_SEGMENT_EPSILON * DEGENERATE_SEGMENT_EPSILON;

export interface WorldBordersData {
  readonly polylines: readonly (readonly LatLon[])[];
  readonly segmentPositions: Float32Array;
  readonly segmentCount: number;
}

type TopoClientTopology = Parameters<typeof mesh>[0];
type TopoClientGeometry = NonNullable<Parameters<typeof mesh>[1]>;
type TopoArc = [number, number][];
type TopoTransform = { scale: [number, number]; translate: [number, number] };

interface ParsedPoint {
  type: 'Point';
  coordinates: number[];
  id?: string | number;
}

interface ParsedMultiPoint {
  type: 'MultiPoint';
  coordinates: number[][];
  id?: string | number;
}

interface ParsedLineString {
  type: 'LineString';
  arcs: number[];
  id?: string | number;
}

interface ParsedMultiLineString {
  type: 'MultiLineString';
  arcs: number[][];
  id?: string | number;
}

interface ParsedPolygon {
  type: 'Polygon';
  arcs: number[][];
  id?: string | number;
}

interface ParsedMultiPolygon {
  type: 'MultiPolygon';
  arcs: number[][][];
  id?: string | number;
}

interface ParsedGeometryCollection {
  type: 'GeometryCollection';
  geometries: ParsedGeometry[];
  id?: string | number;
}

type ParsedGeometry =
  | ParsedPoint
  | ParsedMultiPoint
  | ParsedLineString
  | ParsedMultiLineString
  | ParsedPolygon
  | ParsedMultiPolygon
  | ParsedGeometryCollection;

const EMPTY_BORDERS: WorldBordersData = {
  polylines: [],
  segmentPositions: new Float32Array(0),
  segmentCount: 0,
};

let cachedWorldBorders: WorldBordersData | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseOptionalId(value: unknown): { id?: string | number } | null {
  if (value === undefined) {
    return {};
  }
  if (typeof value === 'string' || isFiniteNumber(value)) {
    return { id: value };
  }
  return null;
}

function parseNumberArray(value: unknown, minLength: number): number[] | null {
  if (!Array.isArray(value) || value.length < minLength) {
    return null;
  }
  const result: number[] = [];
  for (const item of value) {
    if (!isFiniteNumber(item)) {
      return null;
    }
    result.push(item);
  }
  return result;
}

function parseIntArray(value: unknown): number[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: number[] = [];
  for (const item of value) {
    if (!isFiniteNumber(item) || !Number.isInteger(item)) {
      return null;
    }
    result.push(item);
  }
  return result;
}

function parseIntMatrix(value: unknown): number[][] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: number[][] = [];
  for (const row of value) {
    const parsed = parseIntArray(row);
    if (parsed === null) {
      return null;
    }
    result.push(parsed);
  }
  return result;
}

function parseIntTensor(value: unknown): number[][][] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: number[][][] = [];
  for (const matrix of value) {
    const parsed = parseIntMatrix(matrix);
    if (parsed === null) {
      return null;
    }
    result.push(parsed);
  }
  return result;
}

function parsePositionMatrix(value: unknown): number[][] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const result: number[][] = [];
  for (const row of value) {
    const parsed = parseNumberArray(row, 2);
    if (parsed === null) {
      return null;
    }
    result.push(parsed);
  }
  return result;
}

function parseArcs(value: unknown): TopoArc[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const arcs: TopoArc[] = [];
  for (const rawArc of value) {
    if (!Array.isArray(rawArc)) {
      return null;
    }
    const arc: TopoArc = [];
    for (const rawPoint of rawArc) {
      if (!Array.isArray(rawPoint) || rawPoint.length < 2) {
        return null;
      }
      const x: unknown = rawPoint[0];
      const y: unknown = rawPoint[1];
      if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
        return null;
      }
      arc.push([x, y]);
    }
    arcs.push(arc);
  }
  return arcs;
}

function parseTransform(value: unknown): TopoTransform | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    return null;
  }
  const scaleRaw = value.scale;
  const translateRaw = value.translate;
  if (!Array.isArray(scaleRaw) || scaleRaw.length !== 2) {
    return null;
  }
  if (!Array.isArray(translateRaw) || translateRaw.length !== 2) {
    return null;
  }
  const sx: unknown = scaleRaw[0];
  const sy: unknown = scaleRaw[1];
  const tx: unknown = translateRaw[0];
  const ty: unknown = translateRaw[1];
  if (!isFiniteNumber(sx) || !isFiniteNumber(sy) || !isFiniteNumber(tx) || !isFiniteNumber(ty)) {
    return null;
  }
  return {
    scale: [sx, sy],
    translate: [tx, ty],
  };
}

function parseGeometry(value: unknown): ParsedGeometry | null {
  if (!isRecord(value)) {
    return null;
  }
  const idPart = parseOptionalId(value.id);
  if (idPart === null) {
    return null;
  }

  switch (value.type) {
    case 'Point': {
      const coordinates = parseNumberArray(value.coordinates, 2);
      if (coordinates === null) {
        return null;
      }
      return { type: 'Point', coordinates, ...idPart };
    }
    case 'MultiPoint': {
      const coordinates = parsePositionMatrix(value.coordinates);
      if (coordinates === null) {
        return null;
      }
      return { type: 'MultiPoint', coordinates, ...idPart };
    }
    case 'LineString': {
      const arcs = parseIntArray(value.arcs);
      if (arcs === null) {
        return null;
      }
      return { type: 'LineString', arcs, ...idPart };
    }
    case 'MultiLineString': {
      const arcs = parseIntMatrix(value.arcs);
      if (arcs === null) {
        return null;
      }
      return { type: 'MultiLineString', arcs, ...idPart };
    }
    case 'Polygon': {
      const arcs = parseIntMatrix(value.arcs);
      if (arcs === null) {
        return null;
      }
      return { type: 'Polygon', arcs, ...idPart };
    }
    case 'MultiPolygon': {
      const arcs = parseIntTensor(value.arcs);
      if (arcs === null) {
        return null;
      }
      return { type: 'MultiPolygon', arcs, ...idPart };
    }
    case 'GeometryCollection': {
      if (!Array.isArray(value.geometries)) {
        return null;
      }
      const geometries: ParsedGeometry[] = [];
      for (const item of value.geometries) {
        const parsed = parseGeometry(item);
        if (parsed === null) {
          return null;
        }
        geometries.push(parsed);
      }
      return { type: 'GeometryCollection', geometries, ...idPart };
    }
    default:
      return null;
  }
}

function parseArcIndexValid(index: number, arcCount: number): boolean {
  const normalized = index < 0 ? ~index : index;
  return normalized >= 0 && normalized < arcCount;
}

function validateGeometryArcBounds(geometry: ParsedGeometry, arcCount: number): boolean {
  switch (geometry.type) {
    case 'Point':
    case 'MultiPoint':
      return true;
    case 'LineString':
      return geometry.arcs.every((index) => parseArcIndexValid(index, arcCount));
    case 'MultiLineString':
    case 'Polygon':
      return geometry.arcs.every((ring) =>
        ring.every((index) => parseArcIndexValid(index, arcCount)),
      );
    case 'MultiPolygon':
      return geometry.arcs.every((polygon) =>
        polygon.every((ring) => ring.every((index) => parseArcIndexValid(index, arcCount))),
      );
    case 'GeometryCollection':
      return geometry.geometries.every((child) => validateGeometryArcBounds(child, arcCount));
  }
}

function parseCountriesTopology(raw: unknown): {
  readonly topology: TopoClientTopology;
  readonly countries: TopoClientGeometry;
} | null {
  if (!isRecord(raw) || raw.type !== 'Topology') {
    return null;
  }
  const arcs = parseArcs(raw.arcs);
  if (arcs === null) {
    return null;
  }
  const transform = parseTransform(raw.transform);
  if (transform === null) {
    return null;
  }
  if (!isRecord(raw.objects)) {
    return null;
  }
  const rawCountries = raw.objects.countries;
  const countries = parseGeometry(rawCountries);
  if (countries === null || !validateGeometryArcBounds(countries, arcs.length)) {
    return null;
  }

  const topology: TopoClientTopology = {
    type: 'Topology',
    arcs,
    objects: {
      countries,
    },
    ...(transform !== undefined ? { transform } : {}),
  };

  return { topology, countries };
}

export function decodeBorderSegmentsFromTopology(raw: unknown): WorldBordersData | null {
  const parsed = parseCountriesTopology(raw);
  if (parsed === null) {
    return null;
  }

  let multiLine: ReturnType<typeof mesh>;
  try {
    multiLine = mesh(parsed.topology, parsed.countries);
  } catch {
    return null;
  }

  const polylines: LatLon[][] = [];
  const packedSegments: number[] = [];

  for (const rawLine of multiLine.coordinates) {
    if (rawLine.length < 2) {
      continue;
    }
    const line: LatLon[] = [];
    for (const coord of rawLine) {
      const lon = coord[0];
      const lat = coord[1];
      if (!isFiniteNumber(lon) || !isFiniteNumber(lat)) {
        continue;
      }
      line.push({ lat, lon });
    }
    if (line.length < 2) {
      continue;
    }
    polylines.push(line);

    for (let i = 1; i < line.length; i += 1) {
      const prev = line[i - 1];
      const curr = line[i];
      if (prev === undefined || curr === undefined) {
        continue;
      }
      const a = latLonToUnitVec3(prev);
      const b = latLonToUnitVec3(curr);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const chordSq = dx * dx + dy * dy + dz * dz;
      if (chordSq <= DEGENERATE_SEGMENT_EPSILON_SQ) {
        continue;
      }
      packedSegments.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }

  return {
    polylines,
    segmentPositions: new Float32Array(packedSegments),
    segmentCount: packedSegments.length / 6,
  };
}

export function getWorldBorders(): WorldBordersData {
  if (cachedWorldBorders === null) {
    cachedWorldBorders = decodeBorderSegmentsFromTopology(countriesAtlas) ?? EMPTY_BORDERS;
  }
  return cachedWorldBorders;
}
