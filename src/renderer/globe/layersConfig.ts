import {
  AIRPORT_PIN_RADIUS,
  ATMOSPHERE_RADIUS,
  BORDERS_RADIUS,
  CATCHMENT_RADIUS,
  GLOBE_RADIUS,
  OD_DEMAND_RADIUS,
  ROUTE_BASE_RADIUS,
  type OverlayDescriptor,
  type OverlayId,
  type OverlayVisibility,
} from '@/renderer/types';

export interface OverlayRenderConfig {
  readonly radius: number;
  readonly renderOrder: number;
  readonly depthWrite: boolean;
}

export const TERRAIN_OVERLAY_DESCRIPTOR: OverlayDescriptor = {
  id: 'terrain',
  label: 'Terrain',
  order: 0,
  defaultVisible: true,
  toggleable: false,
};

export const BORDERS_OVERLAY_DESCRIPTOR: OverlayDescriptor = {
  id: 'borders',
  label: 'Borders',
  order: 1,
  defaultVisible: true,
  toggleable: true,
};

export const CATCHMENTS_OVERLAY_DESCRIPTOR: OverlayDescriptor = {
  id: 'catchments',
  label: 'Catchments',
  order: 2,
  defaultVisible: true,
  toggleable: true,
};

export const OD_DEMAND_OVERLAY_DESCRIPTOR: OverlayDescriptor = {
  id: 'odDemand',
  label: 'OD Demand',
  order: 3,
  defaultVisible: false,
  toggleable: true,
};

export const ROUTES_OVERLAY_DESCRIPTOR: OverlayDescriptor = {
  id: 'routes',
  label: 'Routes',
  order: 4,
  defaultVisible: true,
  toggleable: true,
};

export const AIRPORTS_OVERLAY_DESCRIPTOR: OverlayDescriptor = {
  id: 'airports',
  label: 'Airports',
  order: 5,
  defaultVisible: true,
  toggleable: true,
};

export const ATMOSPHERE_OVERLAY_DESCRIPTOR: OverlayDescriptor = {
  id: 'atmosphere',
  label: 'Atmosphere',
  order: 6,
  defaultVisible: true,
  toggleable: true,
};

export const BUILT_IN_OVERLAY_DESCRIPTORS: readonly OverlayDescriptor[] = [
  TERRAIN_OVERLAY_DESCRIPTOR,
  BORDERS_OVERLAY_DESCRIPTOR,
  CATCHMENTS_OVERLAY_DESCRIPTOR,
  OD_DEMAND_OVERLAY_DESCRIPTOR,
  ROUTES_OVERLAY_DESCRIPTOR,
  AIRPORTS_OVERLAY_DESCRIPTOR,
  ATMOSPHERE_OVERLAY_DESCRIPTOR,
];

export const OVERLAY_RENDER_CONFIG: Readonly<Record<OverlayId, OverlayRenderConfig>> = {
  terrain: {
    radius: GLOBE_RADIUS,
    renderOrder: 0,
    depthWrite: true,
  },
  borders: {
    radius: BORDERS_RADIUS,
    renderOrder: 1,
    depthWrite: false,
  },
  catchments: {
    radius: CATCHMENT_RADIUS,
    renderOrder: 2,
    depthWrite: false,
  },
  odDemand: {
    radius: OD_DEMAND_RADIUS,
    renderOrder: 3,
    depthWrite: false,
  },
  routes: {
    radius: ROUTE_BASE_RADIUS,
    renderOrder: 4,
    depthWrite: false,
  },
  airports: {
    radius: AIRPORT_PIN_RADIUS,
    renderOrder: 5,
    depthWrite: true,
  },
  atmosphere: {
    radius: ATMOSPHERE_RADIUS,
    renderOrder: 6,
    depthWrite: false,
  },
};

export function createDefaultOverlayVisibility(
  descriptors: readonly OverlayDescriptor[],
): OverlayVisibility {
  const visibility: Record<string, boolean> = {};
  for (const descriptor of descriptors) {
    visibility[descriptor.id] = descriptor.toggleable ? descriptor.defaultVisible : true;
  }
  return visibility;
}
