import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
} from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  resolveDemandTurn,
  type DemandSnapshot,
  type FlightCabinSnapshot,
  type FlightEdge,
  type ResolvedWorld,
} from '@/engine';
import { resolveDiskWorld } from '@tests/helpers/loadDiskDataset';
import { getRouteLoadColorHex } from '@/renderer/math/colors';
import { createGlobeScene } from '@/renderer/globe/globeScene';
import { createAirportsOverlay } from '@/renderer/globe/overlays/airportsOverlay';
import { createCatchmentsOverlay } from '@/renderer/globe/overlays/catchmentsOverlay';
import {
  createOdDemandOverlay,
  OD_CHORD_SEGMENTS,
} from '@/renderer/globe/overlays/odDemandOverlay';
import {
  createRoutesOverlay,
  ROUTE_RIBBON_SEGMENTS,
} from '@/renderer/globe/overlays/routesOverlay';
import type { GlobeOverlayContext } from '@/renderer/globe/types';
import { createResourceRegistry } from '@/renderer/runtime/resourceRegistry';
import { createRenderScheduler } from '@/renderer/runtime/scheduler';
import type { SceneMountContext } from '@/renderer/runtime/types';
import {
  AIRPORT_PIN_RADIUS,
  CATCHMENT_RADIUS,
  OD_DEMAND_RADIUS,
  ROUTE_BASE_RADIUS,
  ROUTE_MAX_ARCH_HEIGHT,
  type AirportNodeVM,
  type GlobeFilters,
  type GlobeRenderState,
  type GlobeViewModel,
  type GroundBridgeVM,
  type OdChordVM,
  type RouteCorridorVM,
  type SelectionEntity,
} from '@/renderer/types';
import {
  buildGlobeViewModel,
  getSelectedAirportOdChords,
  isRouteVisible,
  resolveRouteSlice,
} from '@/renderer/viewModel';

interface OverlayHarness {
  readonly ctx: GlobeOverlayContext;
  readonly root: Group;
  setViewport: (width: number, height: number) => void;
  dispose: () => void;
}

function createOverlayHarness(width = 800, height = 600): OverlayHarness {
  let viewport = { width, height, dpr: 1 };
  const root = new Group();
  const scheduler = createRenderScheduler({
    onFrame: () => false,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => undefined,
  });
  const resources = createResourceRegistry();
  const ctx: GlobeOverlayContext = {
    root,
    scheduler,
    resources,
    qualityTier: 'high',
    getViewportSize: () => viewport,
  };
  return {
    ctx,
    root,
    setViewport: (nextWidth: number, nextHeight: number) => {
      viewport = { width: nextWidth, height: nextHeight, dpr: 1 };
    },
    dispose: () => {
      scheduler.dispose();
      resources.dispose();
    },
  };
}

function buildTestViewModel(): GlobeViewModel {
  const world = resolveDiskWorld(0);
  const result = resolveDemandTurn(world.demandInput);
  if (!result.ok) {
    throw new Error('Expected valid demand snapshot for data overlay tests.');
  }
  return buildGlobeViewModel(world, result.snapshot, 0);
}

function createState(
  overrides: {
    filters?: Partial<GlobeFilters>;
    selected?: SelectionEntity | null;
    hovered?: SelectionEntity | null;
    visibility?: GlobeRenderState['visibility'];
  } = {},
): GlobeRenderState {
  return {
    filters: {
      airlineId: 'ALL',
      cabinClass: 'ALL',
      spillOnly: false,
      terrainPreset: 'earth',
      ...overrides.filters,
    },
    selected: overrides.selected ?? null,
    hovered: overrides.hovered ?? null,
    visibility: overrides.visibility ?? {},
  };
}

function findMultiAirportCatchment(vm: GlobeViewModel): {
  airport: AirportNodeVM;
  siblingCount: number;
} {
  for (const airport of vm.airports) {
    const siblings = new Set<string>();
    for (const regionId of airport.regionIds) {
      const region = vm.regionsById[regionId];
      if (region === undefined) {
        continue;
      }
      for (const candidateId of region.airportIds) {
        if (candidateId !== airport.id) {
          siblings.add(candidateId);
        }
      }
    }
    if (siblings.size > 0) {
      return { airport, siblingCount: siblings.size };
    }
  }
  throw new Error('Expected at least one multi-airport catchment in world snapshot.');
}

describe('AirportsOverlay', () => {
  it('renders pins and halos in 2 InstancedMesh draw calls at 1.0080 R with clean 0-airport handling', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const overlay = createAirportsOverlay();

    overlay.mount(harness.ctx);
    expect(harness.root.children).toHaveLength(2);
    const pinsMesh = harness.root.getObjectByName('airports-pins');
    const halosMesh = harness.root.getObjectByName('airports-halos');
    expect(pinsMesh).toBeInstanceOf(InstancedMesh);
    expect(halosMesh).toBeInstanceOf(InstancedMesh);
    if (!(pinsMesh instanceof InstancedMesh) || !(halosMesh instanceof InstancedMesh)) {
      throw new Error('Expected InstancedMesh nodes for airports overlay.');
    }

    expect(pinsMesh.renderOrder).toBe(5);
    expect(halosMesh.renderOrder).toBe(5);
    expect(pinsMesh.material).toHaveProperty('depthWrite', true);
    expect(halosMesh.material).toHaveProperty('depthWrite', false);

    overlay.update(vm, createState(), harness.ctx);
    expect(pinsMesh.count).toBe(vm.airports.length);
    expect(pinsMesh.visible).toBe(true);
    expect(halosMesh.count).toBe(0);
    expect(halosMesh.visible).toBe(false);

    const matrix = new Matrix4();
    const pos = new Vector3();
    for (let i = 0; i < pinsMesh.count; i += 1) {
      pinsMesh.getMatrixAt(i, matrix);
      pos.setFromMatrixPosition(matrix);
      expect(pos.length()).toBeCloseTo(AIRPORT_PIN_RADIUS, 5);
    }

    const { airport, siblingCount } = findMultiAirportCatchment(vm);
    overlay.update(vm, createState({ selected: { type: 'airport', id: airport.id } }), harness.ctx);
    expect(halosMesh.count).toBe(1 + siblingCount);
    expect(halosMesh.visible).toBe(true);

    overlay.setVisible(false);
    expect(pinsMesh.visible).toBe(false);
    expect(halosMesh.visible).toBe(false);

    overlay.setVisible(true);
    const emptyVm: GlobeViewModel = { ...vm, airports: [], airportsById: {} };
    overlay.update(emptyVm, createState(), harness.ctx);
    expect(pinsMesh.count).toBe(0);
    expect(pinsMesh.visible).toBe(false);
    expect(halosMesh.count).toBe(0);
    expect(halosMesh.visible).toBe(false);

    overlay.dispose();
    expect(harness.root.children).toHaveLength(0);
    harness.dispose();
  });

  it('grows InstancedMesh capacity cleanly and disposes replaced mesh when airport count exceeds initial buffer', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const first = vm.airports[0];
    if (first === undefined) {
      throw new Error('Expected at least one airport.');
    }
    const manyAirports: AirportNodeVM[] = [];
    for (let i = 0; i < 80; i += 1) {
      manyAirports.push({ ...first, id: `AP${String(i)}` });
    }
    const overlay = createAirportsOverlay();
    overlay.mount(harness.ctx);
    const initialPinsMesh = harness.root.getObjectByName('airports-pins');
    expect(initialPinsMesh).toBeInstanceOf(InstancedMesh);
    if (!(initialPinsMesh instanceof InstancedMesh)) {
      throw new Error('Expected initial InstancedMesh.');
    }
    const disposeSpy = vi.spyOn(initialPinsMesh, 'dispose');

    overlay.update({ ...vm, airports: manyAirports }, createState(), harness.ctx);

    const pinsMesh = harness.root.getObjectByName('airports-pins');
    expect(pinsMesh).toBeInstanceOf(InstancedMesh);
    if (pinsMesh instanceof InstancedMesh) {
      expect(pinsMesh).not.toBe(initialPinsMesh);
      expect(disposeSpy).toHaveBeenCalledTimes(1);
      expect(pinsMesh.count).toBe(80);
      expect(pinsMesh.visible).toBe(true);
    }

    overlay.dispose();
    harness.dispose();
  });
});

describe('RoutesOverlay', () => {
  it('builds a single InstancedBufferGeometry ribbon mesh with exact R2 shader math and zero uTime/bubbles', () => {
    const harness = createOverlayHarness(1024, 768);
    const vm = buildTestViewModel();
    const overlay = createRoutesOverlay();

    overlay.mount(harness.ctx);
    expect(harness.root.children).toHaveLength(1);
    const mesh = harness.root.children[0];
    expect(mesh).toBeInstanceOf(Mesh);
    if (!(mesh instanceof Mesh)) {
      throw new Error('Expected single Mesh for routes overlay.');
    }
    expect(mesh.name).toBe('routes-ribbons');
    expect(mesh.renderOrder).toBe(4);
    expect(mesh.frustumCulled).toBe(false);
    expect(mesh.geometry).toBeInstanceOf(InstancedBufferGeometry);
    expect(mesh.material).toBeInstanceOf(ShaderMaterial);
    if (
      !(mesh.geometry instanceof InstancedBufferGeometry) ||
      !(mesh.material instanceof ShaderMaterial)
    ) {
      throw new Error('Expected InstancedBufferGeometry and ShaderMaterial.');
    }

    expect(mesh.material.depthWrite).toBe(false);
    expect('uTime' in mesh.material.uniforms).toBe(false);
    const viewportUniform: unknown = mesh.material.uniforms.uViewport?.value;
    expect(viewportUniform).toBeInstanceOf(Vector2);
    if (viewportUniform instanceof Vector2) {
      expect(viewportUniform.x).toBe(1024);
      expect(viewportUniform.y).toBe(768);
    }

    const vertexShader = mesh.material.vertexShader;
    expect(vertexShader).toContain(ROUTE_BASE_RADIUS.toFixed(4));
    expect(vertexShader).toContain(ROUTE_MAX_ARCH_HEIGHT.toFixed(4));
    expect(vertexShader).toContain('1e-6');
    expect(vertexShader).toContain('sinOmega < COINCIDENT_SIN_EPS && dotAB < 0.0');

    const aT = mesh.geometry.getAttribute('aT');
    expect(aT).toBeInstanceOf(BufferAttribute);
    expect(aT.count).toBe((ROUTE_RIBBON_SEGMENTS + 1) * 2);
    const index = mesh.geometry.getIndex();
    expect(index?.count).toBe(ROUTE_RIBBON_SEGMENTS * 2 * 3);

    overlay.update(vm, createState(), harness.ctx);
    expect(mesh.geometry.instanceCount).toBe(vm.routes.length);
    expect(mesh.visible).toBe(true);

    const paramsAttr = mesh.geometry.getAttribute('aParams');
    expect(paramsAttr).toBeInstanceOf(InstancedBufferAttribute);
    if (paramsAttr instanceof InstancedBufferAttribute) {
      for (let i = 0; i < mesh.geometry.instanceCount; i += 1) {
        const archHeight = paramsAttr.getX(i);
        expect(archHeight).toBeLessThanOrEqual(ROUTE_MAX_ARCH_HEIGHT + 1e-6);
        expect(ROUTE_BASE_RADIUS + archHeight).toBeLessThanOrEqual(1.090001);
      }
    }

    harness.setViewport(1280, 720);
    overlay.update(vm, createState(), harness.ctx);
    if (viewportUniform instanceof Vector2) {
      expect(viewportUniform.x).toBe(1280);
      expect(viewportUniform.y).toBe(720);
    }

    overlay.dispose();
    expect(harness.root.children).toHaveLength(0);
    harness.dispose();
  });

  it('compacts instanceCount for filters, updates aColor for cabin slices, and handles 0 visible routes', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const overlay = createRoutesOverlay();

    overlay.mount(harness.ctx);
    const mesh = harness.root.children[0];
    if (!(mesh instanceof Mesh) || !(mesh.geometry instanceof InstancedBufferGeometry)) {
      throw new Error('Expected InstancedBufferGeometry mesh.');
    }

    const baseRoute = vm.routes[0];
    if (baseRoute === undefined) {
      throw new Error('Expected at least one route.');
    }
    const syntheticRoute: RouteCorridorVM = {
      ...baseRoute,
      id: 'SYN-CABIN-COLOR',
      airlineId: 'SYN',
      colorHex: 0x38bdf8,
      spilledDemand: 0,
      loadFactor: 0.5,
      cabins: {
        economy: {
          cabin: 'economy',
          seatsOffered: 100,
          passengersBoarded: 50,
          localPassengers: 50,
          connectingPassengers: 0,
          roundTripPassengers: 50,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 50, leisure: 0, business: 0, first: 0 },
          loadFactor: 0.5,
          revenue: 5000,
          spilledDemand: 0,
          colorHex: 0x38bdf8,
        },
        business: {
          cabin: 'business',
          seatsOffered: 20,
          passengersBoarded: 20,
          localPassengers: 20,
          connectingPassengers: 0,
          roundTripPassengers: 20,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 0, leisure: 0, business: 20, first: 0 },
          loadFactor: 1,
          revenue: 25000,
          spilledDemand: 7,
          colorHex: 0xf43f5e,
        },
      },
    };
    const cabinTestVm: GlobeViewModel = {
      ...vm,
      routes: [syntheticRoute],
      routesById: { [syntheticRoute.id]: syntheticRoute },
    };

    const expectedAll = new Color(resolveRouteSlice(syntheticRoute, 'ALL')?.colorHex ?? 0);
    const expectedBiz = new Color(resolveRouteSlice(syntheticRoute, 'business')?.colorHex ?? 0);
    expect(expectedAll.getHex()).not.toBe(expectedBiz.getHex());

    overlay.update(cabinTestVm, createState(), harness.ctx);
    expect(mesh.geometry.instanceCount).toBe(1);
    const colorAttrAll = mesh.geometry.getAttribute('aColor');
    expect(colorAttrAll.getX(0)).toBeCloseTo(expectedAll.r, 5);
    expect(colorAttrAll.getY(0)).toBeCloseTo(expectedAll.g, 5);
    expect(colorAttrAll.getZ(0)).toBeCloseTo(expectedAll.b, 5);

    overlay.update(cabinTestVm, createState({ filters: { cabinClass: 'business' } }), harness.ctx);
    expect(mesh.geometry.instanceCount).toBe(1);
    const colorAttrBiz = mesh.geometry.getAttribute('aColor');
    expect(colorAttrBiz.getX(0)).toBeCloseTo(expectedBiz.r, 5);
    expect(colorAttrBiz.getY(0)).toBeCloseTo(expectedBiz.g, 5);
    expect(colorAttrBiz.getZ(0)).toBeCloseTo(expectedBiz.b, 5);

    const spillFilter: GlobeFilters = {
      airlineId: 'ALL',
      cabinClass: 'economy',
      spillOnly: true,
      terrainPreset: 'earth',
    };
    expect(isRouteVisible(syntheticRoute, spillFilter)).toBe(false);
    overlay.update(cabinTestVm, createState({ filters: spillFilter }), harness.ctx);
    expect(mesh.geometry.instanceCount).toBe(0);
    expect(mesh.visible).toBe(false);

    const airlineFilter: GlobeFilters = {
      airlineId: 'NON_EXISTENT_AIRLINE',
      cabinClass: 'ALL',
      spillOnly: false,
      terrainPreset: 'earth',
    };
    overlay.update(vm, createState({ filters: airlineFilter }), harness.ctx);
    expect(mesh.geometry.instanceCount).toBe(0);
    expect(mesh.visible).toBe(false);

    const realSpillFilter: GlobeFilters = {
      airlineId: 'ALL',
      cabinClass: 'ALL',
      spillOnly: true,
      terrainPreset: 'earth',
    };
    const expectedSpillCount = vm.routes.filter((r) => isRouteVisible(r, realSpillFilter)).length;
    overlay.update(vm, createState({ filters: realSpillFilter }), harness.ctx);
    expect(mesh.geometry.instanceCount).toBe(expectedSpillCount);
    expect(mesh.visible).toBe(expectedSpillCount > 0);

    overlay.dispose();
    harness.dispose();
  });

  it('disposes replaced InstancedBufferGeometry on growth and encodes linear aColor via colorspace_fragment', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const baseRoute = vm.routes[0];
    if (baseRoute === undefined) {
      throw new Error('Expected at least one route.');
    }

    const overlay = createRoutesOverlay();
    overlay.mount(harness.ctx);
    const mesh = harness.root.children[0];
    if (
      !(mesh instanceof Mesh) ||
      !(mesh.geometry instanceof InstancedBufferGeometry) ||
      !(mesh.material instanceof ShaderMaterial)
    ) {
      throw new Error('Expected routes mesh with InstancedBufferGeometry and ShaderMaterial.');
    }

    expect(mesh.material.fragmentShader).toContain('#include <colorspace_fragment>');

    const initialGeometry = mesh.geometry;
    const disposeSpy = vi.spyOn(initialGeometry, 'dispose');
    const manyRoutes: RouteCorridorVM[] = [];
    for (let i = 0; i < 150; i += 1) {
      manyRoutes.push({ ...baseRoute, id: `RT-GROW-${String(i)}` });
    }

    overlay.update({ ...vm, routes: manyRoutes }, createState(), harness.ctx);

    expect(mesh.geometry).toBeInstanceOf(InstancedBufferGeometry);
    expect(mesh.geometry).not.toBe(initialGeometry);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    if (mesh.geometry instanceof InstancedBufferGeometry) {
      expect(mesh.geometry.instanceCount).toBe(150);
    }

    overlay.dispose();
    harness.dispose();
  });

  it('renders 1 ribbon per bidirectional corridor with volume-scaled width, bottleneck color, and airport adjacency', () => {
    const harness = createOverlayHarness();
    const baseWorld = resolveDiskWorld(0);
    const apA = baseWorld.demandInput.airports.find((a) => a.active);
    const apB = baseWorld.demandInput.airports.find((a) => a.active && a.id !== apA?.id);
    const apC = baseWorld.demandInput.airports.find(
      (a) => a.active && a.id !== apA?.id && a.id !== apB?.id,
    );
    if (apA === undefined || apB === undefined || apC === undefined) {
      throw new Error('Expected at least three active airports.');
    }

    const makeEdge = (
      id: string,
      originAirportId: string,
      destinationAirportId: string,
      airlineId: string,
    ): FlightEdge => ({
      id,
      airlineId,
      originAirportId,
      destinationAirportId,
      frequencyPerTurn: 14,
      flightMinutes: 120,
      reliability: 0.9,
      groundQuality: 0.8,
      cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 }],
    });

    const makeCabin = (
      flightEdgeId: string,
      originAirportId: string,
      destinationAirportId: string,
      airlineId: string,
      seatsOffered: number,
      passengersBoarded: number,
      spilledDemand: number,
    ): FlightCabinSnapshot => ({
      flightEdgeId,
      airlineId,
      originAirportId,
      destinationAirportId,
      cabin: 'economy',
      seatsOffered,
      passengersBoarded,
      localPassengers: passengersBoarded,
      connectingPassengers: 0,
      roundTripPassengers: passengersBoarded,
      oneWayPassengers: 0,
      passengersBySegment: { budget: passengersBoarded, leisure: 0, business: 0, first: 0 },
      loadFactor: seatsOffered > 0 ? passengersBoarded / seatsOffered : 0,
      revenue: passengersBoarded * 100,
      spilledDemand,
    });

    const buildVm = (
      edges: readonly FlightEdge[],
      cabins: readonly FlightCabinSnapshot[],
    ): GlobeViewModel => {
      const world: ResolvedWorld = {
        ...baseWorld,
        demandInput: { ...baseWorld.demandInput, flightEdges: edges },
      };
      const snapshot: DemandSnapshot = {
        flightCabins: cabins,
        odMarkets: [],
        regionAirlines: [],
        diagnostics: {
          totalSystemPotentialDemand: 0,
          reachablePotentialDemand: 0,
          evaluatedOdPairs: 0,
          reachablePaths: 0,
          candidateItineraries: 0,
          iterationsRun: 0,
          residualSpill: 0,
          totalBoardedTrips: 0,
          totalDoNotFlyDemand: 0,
        },
      };
      return buildGlobeViewModel(world, snapshot, 0);
    };

    const singleVm = buildVm(
      [makeEdge('e-ab', apA.id, apB.id, 'AZ')],
      [makeCabin('e-ab', apA.id, apB.id, 'AZ', 5_000, 2_000, 0)],
    );
    const biVm = buildVm(
      [makeEdge('e-ab', apA.id, apB.id, 'AZ'), makeEdge('e-ba', apB.id, apA.id, 'AZ')],
      [
        makeCabin('e-ab', apA.id, apB.id, 'AZ', 5_000, 2_000, 0),
        makeCabin('e-ba', apB.id, apA.id, 'AZ', 10_000, 9_500, 12),
      ],
    );

    expect(biVm.routes).toHaveLength(1);
    const corridor = biVm.routes[0];
    if (corridor === undefined) {
      throw new Error('Expected single bidirectional corridor.');
    }

    const overlay = createRoutesOverlay();
    overlay.mount(harness.ctx);
    const mesh = harness.root.children[0];
    if (!(mesh instanceof Mesh) || !(mesh.geometry instanceof InstancedBufferGeometry)) {
      throw new Error('Expected InstancedBufferGeometry mesh.');
    }

    overlay.update(singleVm, createState(), harness.ctx);
    const singleHalfWidth = mesh.geometry.getAttribute('aParams').getZ(0);

    overlay.update(biVm, createState(), harness.ctx);
    expect(mesh.geometry.instanceCount).toBe(1);
    const paramsAttr = mesh.geometry.getAttribute('aParams');
    const colorAttr = mesh.geometry.getAttribute('aColor');
    expect(paramsAttr.getZ(0)).toBeCloseTo(1.15 + Math.min(1, 15_000 / 20_000) * 0.9, 5);
    expect(paramsAttr.getZ(0)).toBeGreaterThan(singleHalfWidth);
    expect(paramsAttr.getW(0)).toBeCloseTo(0.88, 5);

    const expectedBottleneckColor = new Color(getRouteLoadColorHex(0.95, 12));
    expect(colorAttr.getX(0)).toBeCloseTo(expectedBottleneckColor.r, 5);
    expect(colorAttr.getY(0)).toBeCloseTo(expectedBottleneckColor.g, 5);
    expect(colorAttr.getZ(0)).toBeCloseTo(expectedBottleneckColor.b, 5);

    const baseHalfWidth = paramsAttr.getZ(0);

    overlay.update(
      biVm,
      createState({ selected: { type: 'airport', id: corridor.minAirportId } }),
      harness.ctx,
    );
    expect(paramsAttr.getZ(0)).toBeCloseTo(baseHalfWidth + 0.7, 5);
    expect(paramsAttr.getW(0)).toBeCloseTo(0.92, 5);

    overlay.update(
      biVm,
      createState({ selected: { type: 'airport', id: corridor.maxAirportId } }),
      harness.ctx,
    );
    expect(paramsAttr.getZ(0)).toBeCloseTo(baseHalfWidth + 0.7, 5);
    expect(paramsAttr.getW(0)).toBeCloseTo(0.92, 5);

    overlay.update(
      biVm,
      createState({ hovered: { type: 'airport', id: corridor.minAirportId } }),
      harness.ctx,
    );
    expect(paramsAttr.getZ(0)).toBeCloseTo(baseHalfWidth + 0.5, 5);
    expect(paramsAttr.getW(0)).toBeCloseTo(0.88, 5);

    overlay.update(biVm, createState({ selected: { type: 'airport', id: apC.id } }), harness.ctx);
    expect(paramsAttr.getZ(0)).toBeCloseTo(baseHalfWidth, 5);
    expect(paramsAttr.getW(0)).toBeCloseTo(0.22, 5);

    overlay.dispose();
    harness.dispose();
  });

  it('uses bottleneck loadFactor color without spill, caps width at 20k seats, and highlights hovered maxAirportId', () => {
    const harness = createOverlayHarness();
    const baseWorld = resolveDiskWorld(0);
    const apA = baseWorld.demandInput.airports.find((a) => a.active);
    const apB = baseWorld.demandInput.airports.find((a) => a.active && a.id !== apA?.id);
    if (apA === undefined || apB === undefined) {
      throw new Error('Expected at least two active airports.');
    }

    const world: ResolvedWorld = {
      ...baseWorld,
      demandInput: {
        ...baseWorld.demandInput,
        flightEdges: [
          {
            id: 'e-ab',
            airlineId: 'AZ',
            originAirportId: apA.id,
            destinationAirportId: apB.id,
            frequencyPerTurn: 14,
            flightMinutes: 120,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 }],
          },
          {
            id: 'e-ba',
            airlineId: 'AZ',
            originAirportId: apB.id,
            destinationAirportId: apA.id,
            frequencyPerTurn: 14,
            flightMinutes: 120,
            reliability: 0.9,
            groundQuality: 0.8,
            cabins: [{ cabin: 'economy', seatsOffered: 100, fare: 100, quality: 0.7 }],
          },
        ],
      },
    };
    const snapshot: DemandSnapshot = {
      flightCabins: [
        {
          flightEdgeId: 'e-ab',
          airlineId: 'AZ',
          originAirportId: apA.id,
          destinationAirportId: apB.id,
          cabin: 'economy',
          seatsOffered: 15_000,
          passengersBoarded: 6_000,
          localPassengers: 6_000,
          connectingPassengers: 0,
          roundTripPassengers: 6_000,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 6_000, leisure: 0, business: 0, first: 0 },
          loadFactor: 0.4,
          revenue: 600_000,
          spilledDemand: 0,
        },
        {
          flightEdgeId: 'e-ba',
          airlineId: 'AZ',
          originAirportId: apB.id,
          destinationAirportId: apA.id,
          cabin: 'economy',
          seatsOffered: 15_000,
          passengersBoarded: 14_250,
          localPassengers: 14_250,
          connectingPassengers: 0,
          roundTripPassengers: 14_250,
          oneWayPassengers: 0,
          passengersBySegment: { budget: 14_250, leisure: 0, business: 0, first: 0 },
          loadFactor: 0.95,
          revenue: 1_425_000,
          spilledDemand: 0,
        },
      ],
      odMarkets: [],
      regionAirlines: [],
      diagnostics: {
        totalSystemPotentialDemand: 0,
        reachablePotentialDemand: 0,
        evaluatedOdPairs: 0,
        reachablePaths: 0,
        candidateItineraries: 0,
        iterationsRun: 0,
        residualSpill: 0,
        totalBoardedTrips: 0,
        totalDoNotFlyDemand: 0,
      },
    };
    const vm = buildGlobeViewModel(world, snapshot, 0);
    const corridor = vm.routes[0];
    if (corridor === undefined) {
      throw new Error('Expected single bidirectional corridor.');
    }

    const overlay = createRoutesOverlay();
    overlay.mount(harness.ctx);
    const mesh = harness.root.children[0];
    if (!(mesh instanceof Mesh) || !(mesh.geometry instanceof InstancedBufferGeometry)) {
      throw new Error('Expected InstancedBufferGeometry mesh.');
    }

    overlay.update(vm, createState(), harness.ctx);
    const paramsAttr = mesh.geometry.getAttribute('aParams');
    const colorAttr = mesh.geometry.getAttribute('aColor');
    expect(paramsAttr.getZ(0)).toBeCloseTo(1.15 + 0.9, 5);
    expect(paramsAttr.getW(0)).toBeCloseTo(0.68, 5);

    const expectedBottleneck = new Color(getRouteLoadColorHex(0.95, 0));
    const weightedWrong = new Color(getRouteLoadColorHex((6_000 + 14_250) / 30_000, 0));
    expect(expectedBottleneck.getHex()).not.toBe(weightedWrong.getHex());
    expect(colorAttr.getX(0)).toBeCloseTo(expectedBottleneck.r, 5);
    expect(colorAttr.getY(0)).toBeCloseTo(expectedBottleneck.g, 5);
    expect(colorAttr.getZ(0)).toBeCloseTo(expectedBottleneck.b, 5);

    overlay.update(
      vm,
      createState({ hovered: { type: 'airport', id: corridor.maxAirportId } }),
      harness.ctx,
    );
    expect(paramsAttr.getZ(0)).toBeCloseTo(1.15 + 0.9 + 0.5, 5);
    expect(paramsAttr.getW(0)).toBeCloseTo(0.88, 5);

    overlay.dispose();
    harness.dispose();
  });
});

describe('OdDemandOverlay & CatchmentsOverlay', () => {
  it('renders OD demand chords in a single LineSegments call and highlights selected airport chords', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const overlay = createOdDemandOverlay();

    expect(overlay.descriptor.defaultVisible).toBe(false);
    overlay.mount(harness.ctx);
    expect(harness.root.children).toHaveLength(1);
    const lines = harness.root.children[0];
    expect(lines).toBeInstanceOf(LineSegments);
    if (!(lines instanceof LineSegments)) {
      throw new Error('Expected LineSegments.');
    }
    const geometry: unknown = lines.geometry;
    expect(geometry).toBeInstanceOf(BufferGeometry);
    if (!(geometry instanceof BufferGeometry)) {
      throw new Error('Expected BufferGeometry.');
    }
    expect(lines.renderOrder).toBe(3);
    expect(lines.material).toBeInstanceOf(LineBasicMaterial);
    if (lines.material instanceof LineBasicMaterial) {
      expect(lines.material.depthWrite).toBe(false);
    }

    overlay.update(vm, createState(), harness.ctx);
    expect(lines.visible).toBe(false);
    expect(geometry.drawRange.count).toBe(vm.odChords.length * OD_CHORD_SEGMENTS * 2);

    overlay.setVisible(true);
    expect(lines.visible).toBe(true);

    const posAttr: unknown = geometry.getAttribute('position');
    expect(posAttr).toBeInstanceOf(BufferAttribute);
    if (!(posAttr instanceof BufferAttribute)) {
      throw new Error('Expected position BufferAttribute.');
    }
    for (let i = 0; i < geometry.drawRange.count; i += 1) {
      const r = Math.hypot(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      expect(r).toBeGreaterThanOrEqual(OD_DEMAND_RADIUS - 1e-4);
      expect(r).toBeLessThanOrEqual(1.036);
    }

    const airportWithRegion = vm.airports.find((a) => a.regionIds.length > 0);
    if (airportWithRegion === undefined) {
      throw new Error('Expected airport with connected region.');
    }
    const expectedIds = new Set(vm.odChords.map((c) => c.id));
    for (const chord of getSelectedAirportOdChords(vm, airportWithRegion.id)) {
      expectedIds.add(chord.id);
    }
    overlay.update(
      vm,
      createState({ selected: { type: 'airport', id: airportWithRegion.id } }),
      harness.ctx,
    );
    expect(geometry.drawRange.count).toBe(expectedIds.size * OD_CHORD_SEGMENTS * 2);

    overlay.update({ ...vm, odChords: [], odChordsByRegion: {} }, createState(), harness.ctx);
    expect(geometry.drawRange.count).toBe(0);
    expect(lines.visible).toBe(false);

    overlay.dispose();
    expect(harness.root.children).toHaveLength(0);
    harness.dispose();
  });

  it('renders catchments in a single LineSegments call at 1.0040 R with selection highlight and 0-bridge safety', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const overlay = createCatchmentsOverlay();

    expect(overlay.descriptor.defaultVisible).toBe(true);
    overlay.mount(harness.ctx);
    expect(harness.root.children).toHaveLength(1);
    const lines = harness.root.children[0];
    expect(lines).toBeInstanceOf(LineSegments);
    if (!(lines instanceof LineSegments)) {
      throw new Error('Expected LineSegments.');
    }
    const geometry: unknown = lines.geometry;
    expect(geometry).toBeInstanceOf(BufferGeometry);
    if (!(geometry instanceof BufferGeometry)) {
      throw new Error('Expected BufferGeometry.');
    }
    expect(lines.renderOrder).toBe(2);
    expect(lines.material).toBeInstanceOf(LineBasicMaterial);
    if (lines.material instanceof LineBasicMaterial) {
      expect(lines.material.depthWrite).toBe(false);
    }

    overlay.update(vm, createState(), harness.ctx);
    expect(lines.visible).toBe(true);
    expect(geometry.drawRange.count).toBe(vm.bridges.length * 2);

    const posAttr: unknown = geometry.getAttribute('position');
    expect(posAttr).toBeInstanceOf(BufferAttribute);
    if (!(posAttr instanceof BufferAttribute)) {
      throw new Error('Expected position BufferAttribute.');
    }
    for (let i = 0; i < geometry.drawRange.count; i += 1) {
      const r = Math.hypot(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      expect(r).toBeCloseTo(CATCHMENT_RADIUS, 5);
    }

    const firstBridge = vm.bridges[0];
    if (firstBridge === undefined) {
      throw new Error('Expected at least one bridge.');
    }
    const defaultColorAttr: unknown = geometry.getAttribute('color');
    if (!(defaultColorAttr instanceof BufferAttribute)) {
      throw new Error('Expected color BufferAttribute.');
    }
    const defaultR = defaultColorAttr.getX(0);
    const defaultG = defaultColorAttr.getY(0);
    const defaultB = defaultColorAttr.getZ(0);

    overlay.update(
      vm,
      createState({ selected: { type: 'airport', id: firstBridge.airportId } }),
      harness.ctx,
    );
    const selectedColorAttr: unknown = geometry.getAttribute('color');
    if (!(selectedColorAttr instanceof BufferAttribute)) {
      throw new Error('Expected color BufferAttribute.');
    }
    const changed =
      Math.abs(selectedColorAttr.getX(0) - defaultR) > 1e-3 ||
      Math.abs(selectedColorAttr.getY(0) - defaultG) > 1e-3 ||
      Math.abs(selectedColorAttr.getZ(0) - defaultB) > 1e-3;
    expect(changed).toBe(true);

    overlay.update({ ...vm, bridges: [] }, createState(), harness.ctx);
    expect(geometry.drawRange.count).toBe(0);
    expect(lines.visible).toBe(false);

    overlay.dispose();
    expect(harness.root.children).toHaveLength(0);
    harness.dispose();
  });

  it('keeps OD demand chords on exact 1.0055 R shell and disposes replaced BufferGeometry on growth', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const overlay = createOdDemandOverlay();

    overlay.mount(harness.ctx);
    const lines = harness.root.children[0];
    if (!(lines instanceof LineSegments) || !(lines.geometry instanceof BufferGeometry)) {
      throw new Error('Expected LineSegments with BufferGeometry.');
    }

    overlay.update(vm, createState(), harness.ctx);
    const posAttr: unknown = lines.geometry.getAttribute('position');
    if (!(posAttr instanceof BufferAttribute)) {
      throw new Error('Expected position BufferAttribute.');
    }
    for (let i = 0; i < lines.geometry.drawRange.count; i += 1) {
      const r = Math.hypot(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
      expect(r).toBeCloseTo(OD_DEMAND_RADIUS, 4);
    }

    const baseChord = vm.odChords[0];
    if (baseChord === undefined) {
      throw new Error('Expected at least one OD chord.');
    }
    const initialGeometry = lines.geometry;
    const disposeSpy = vi.spyOn(initialGeometry, 'dispose');
    const manyChords: OdChordVM[] = [];
    for (let i = 0; i < 45; i += 1) {
      manyChords.push({ ...baseChord, id: `OD-GROW-${String(i)}` });
    }

    overlay.update({ ...vm, odChords: manyChords }, createState(), harness.ctx);

    expect(lines.geometry).toBeInstanceOf(BufferGeometry);
    expect(lines.geometry).not.toBe(initialGeometry);
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    overlay.dispose();
    harness.dispose();
  });

  it('disposes replaced BufferGeometry when catchment bridges exceed initial capacity', () => {
    const harness = createOverlayHarness();
    const vm = buildTestViewModel();
    const baseBridge = vm.bridges[0];
    if (baseBridge === undefined) {
      throw new Error('Expected at least one bridge.');
    }

    const overlay = createCatchmentsOverlay();
    overlay.mount(harness.ctx);
    const lines = harness.root.children[0];
    if (!(lines instanceof LineSegments) || !(lines.geometry instanceof BufferGeometry)) {
      throw new Error('Expected LineSegments with BufferGeometry.');
    }

    const initialGeometry = lines.geometry;
    const disposeSpy = vi.spyOn(initialGeometry, 'dispose');
    const manyBridges: GroundBridgeVM[] = [];
    for (let i = 0; i < 80; i += 1) {
      manyBridges.push({ ...baseBridge, id: `BR-GROW-${String(i)}` });
    }

    overlay.update({ ...vm, bridges: manyBridges }, createState(), harness.ctx);

    expect(lines.geometry).toBeInstanceOf(BufferGeometry);
    expect(lines.geometry).not.toBe(initialGeometry);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    if (lines.geometry instanceof BufferGeometry) {
      expect(lines.geometry.drawRange.count).toBe(160);
    }

    overlay.dispose();
    harness.dispose();
  });
});

describe('createGlobeScene built-in overlay wiring', () => {
  it('registers all 7 built-in overlays in exact order and syncs route uViewport on resize', () => {
    const vm = buildTestViewModel();
    const scene = createGlobeScene();
    expect(scene.getOverlays().map((d) => d.id)).toEqual([
      'terrain',
      'borders',
      'catchments',
      'odDemand',
      'routes',
      'airports',
      'atmosphere',
    ]);

    const hostElement = document.createElement('div');
    const canvas = document.createElement('canvas');
    hostElement.appendChild(canvas);
    let viewport = { width: 800, height: 600, dpr: 1 };
    const scheduler = createRenderScheduler({
      onFrame: () => false,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => undefined,
    });
    const resources = createResourceRegistry();

    const captured: { scene: Scene | null } = { scene: null };
    const renderOnce = vi.fn((s: Scene) => {
      captured.scene = s;
    });

    const ctx: SceneMountContext = {
      hostElement,
      canvas,
      scheduler,
      resources,
      qualityTier: 'high',
      reducedMotion: true,
      renderOnce,
      getViewportSize: () => viewport,
    };

    scene.mount(ctx);
    scene.setViewModel(vm);
    scene.renderFrame(100);

    expect(captured.scene).not.toBeNull();
    const routesObj = captured.scene?.getObjectByName('routes-ribbons');
    expect(routesObj).toBeInstanceOf(Mesh);
    if (routesObj instanceof Mesh && routesObj.material instanceof ShaderMaterial) {
      const uniform: unknown = routesObj.material.uniforms.uViewport?.value;
      expect(uniform).toBeInstanceOf(Vector2);
      if (uniform instanceof Vector2) {
        expect(uniform.x).toBe(800);
        expect(uniform.y).toBe(600);
      }

      viewport = { width: 1440, height: 900, dpr: 2 };
      scene.resize(1440, 900, 2);
      if (uniform instanceof Vector2) {
        expect(uniform.x).toBe(1440);
        expect(uniform.y).toBe(900);
      }
    }

    scene.dispose();
    resources.dispose();
    scheduler.dispose();
  });

  it('handles resize before setViewModel cleanly and syncs uViewport once viewModel arrives', () => {
    const vm = buildTestViewModel();
    const scene = createGlobeScene();
    const hostElement = document.createElement('div');
    const canvas = document.createElement('canvas');
    hostElement.appendChild(canvas);
    let viewport = { width: 800, height: 600, dpr: 1 };
    const scheduler = createRenderScheduler({
      onFrame: () => false,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => undefined,
    });
    const resources = createResourceRegistry();

    const captured: { scene: Scene | null } = { scene: null };
    const ctx: SceneMountContext = {
      hostElement,
      canvas,
      scheduler,
      resources,
      qualityTier: 'high',
      reducedMotion: true,
      renderOnce: (s: Scene) => {
        captured.scene = s;
      },
      getViewportSize: () => viewport,
    };

    scene.mount(ctx);
    viewport = { width: 1280, height: 720, dpr: 2 };
    expect(() => {
      scene.resize(1280, 720, 2);
    }).not.toThrow();

    scene.setViewModel(vm);
    scene.renderFrame(100);

    const routesObj = captured.scene?.getObjectByName('routes-ribbons');
    expect(routesObj).toBeInstanceOf(Mesh);
    if (routesObj instanceof Mesh && routesObj.material instanceof ShaderMaterial) {
      const uniform: unknown = routesObj.material.uniforms.uViewport?.value;
      expect(uniform).toBeInstanceOf(Vector2);
      if (uniform instanceof Vector2) {
        expect(uniform.x).toBe(1280);
        expect(uniform.y).toBe(720);
      }
    }

    scene.dispose();
    resources.dispose();
    scheduler.dispose();
  });

  it('calls onResize on resize without calling update on other overlays', () => {
    const vm = buildTestViewModel();
    let otherUpdateCount = 0;
    let otherResizeCount = 0;
    const observerOverlay = {
      descriptor: {
        id: 'resize-spy',
        label: 'Resize Spy',
        order: 99,
        defaultVisible: true,
        toggleable: true,
      },
      mount: (): void => undefined,
      update: (): void => {
        otherUpdateCount += 1;
      },
      onResize: (): void => {
        otherResizeCount += 1;
      },
      setVisible: (): void => undefined,
      dispose: (): void => undefined,
    };

    const scene = createGlobeScene({ extraOverlays: [observerOverlay] });
    const hostElement = document.createElement('div');
    const canvas = document.createElement('canvas');
    hostElement.appendChild(canvas);
    let viewport = { width: 800, height: 600, dpr: 1 };
    const scheduler = createRenderScheduler({
      onFrame: () => false,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => undefined,
    });
    const resources = createResourceRegistry();

    const captured: { scene: Scene | null } = { scene: null };
    const ctx: SceneMountContext = {
      hostElement,
      canvas,
      scheduler,
      resources,
      qualityTier: 'high',
      reducedMotion: true,
      renderOnce: (s: Scene) => {
        captured.scene = s;
      },
      getViewportSize: () => viewport,
    };

    scene.mount(ctx);
    scene.setViewModel(vm);
    scene.renderFrame(100);
    expect(otherUpdateCount).toBe(1);
    expect(otherResizeCount).toBe(0);

    viewport = { width: 1024, height: 768, dpr: 2 };
    scene.resize(1024, 768, 2);

    expect(otherUpdateCount).toBe(1);
    expect(otherResizeCount).toBe(1);

    const routesObj = captured.scene?.getObjectByName('routes-ribbons');
    expect(routesObj).toBeInstanceOf(Mesh);
    if (routesObj instanceof Mesh && routesObj.material instanceof ShaderMaterial) {
      const uniform: unknown = routesObj.material.uniforms.uViewport?.value;
      expect(uniform).toBeInstanceOf(Vector2);
      if (uniform instanceof Vector2) {
        expect(uniform.x).toBe(1024);
        expect(uniform.y).toBe(768);
      }
    }

    scene.dispose();
    resources.dispose();
    scheduler.dispose();
  });
});
