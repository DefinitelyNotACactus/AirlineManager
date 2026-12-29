export interface AttributionEntry {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly license: string;
  readonly summary: string;
}

export const DATA_ATTRIBUTIONS: readonly AttributionEntry[] = Object.freeze([
  {
    id: 'natural-earth-world-atlas',
    title: 'World Country Boundaries (1:110m)',
    source: 'Natural Earth via world-atlas@2.0.2',
    license: 'Public Domain (CC0 / Natural Earth)',
    summary: 'Simplified global country polygons decoded offline to 3D unit-sphere line segments.',
  },
  {
    id: 'topojson-client',
    title: 'TopoJSON Geometry Decoder',
    source: 'topojson-client@3.1.0',
    license: 'ISC License',
    summary: 'Client-side decoding of bundled TopoJSON arcs into vector border segments.',
  },
  {
    id: 'curated-aviation-snapshot',
    title: '2026-12 Curated Network Snapshot',
    source: 'Open-reference airport coordinates & stylized airline baselines',
    license: 'MIT License (AirlineManager project data)',
    summary:
      'Static curated snapshot of 23 metropolitan regions, 31 commercial airports, and 6 fictional airlines with zero runtime network requests.',
  },
]);
