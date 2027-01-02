import type {
  AllianceGroup,
  DemandEngineInput,
  EraConfig,
  FlightEdge,
  RegionalBrandMemory,
} from '@/engine/demand/types';
import type { AircraftModelSeed, ManufacturerSeed } from '@/engine/fleet/types';

export const DEFAULT_DATASET_VERSION = 'world-prototype-2026.12.2';

export const DEFAULT_SCENARIO_ID = 'default';

export const ENTITY_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;

export const COMPOSITE_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}\|[A-Za-z0-9_-]{1,64}$/;

export const FORBIDDEN_RECORD_KEYS: readonly string[] = Object.freeze([
  '__proto__',
  'constructor',
  'prototype',
]);

export type SeasonalityProfile = 'auto';

export type AccessType = 'urban' | 'metro' | 'regional' | 'rail';

export type DisplayTier = 1 | 2 | 3 | 4;

export type RegionEconomicField = 'population' | 'gdpPerCapita' | 'tourismAppeal' | 'businessIndex';

export type AirportFrictionField = 'minConnectionMinutes' | 'transferFrictionMinutes';

export type BridgeCostField = 'travelMinutes' | 'transitCost';

export type AffinityOptionalField = 'railCompetitionFactor' | 'oneWayShareOverride';

export type ArithmeticOp = 'mul' | 'add';

export type TimelineTargetType = 'region' | 'airport' | 'bridge' | 'affinity';

export type TimedModifierTargetType = 'region' | 'country' | 'airport' | 'bridge' | 'affinity';

export type TimelineOp = 'mul' | 'add' | 'floor' | 'ceil' | 'set' | 'lifecycle';

export interface RegionSeed {
  readonly id: string;
  readonly name: string;
  readonly countryCode: string;
  readonly lat: number;
  readonly lon: number;
  readonly population: number;
  readonly gdpPerCapita: number;
  readonly tourismAppeal: number;
  readonly businessIndex: number;
  readonly seasonalityBase: number;
  readonly seasonalityProfile: SeasonalityProfile;
  readonly landmassId: string;
  readonly languageGroup: string;
}

export interface AirportSeed {
  readonly id: string;
  readonly iata: string | null;
  readonly icao: string | null;
  readonly name: string;
  readonly city: string;
  readonly countryCode: string;
  readonly lat: number;
  readonly lon: number;
  readonly elevationFt: number | null;
  readonly maxRunwayFt: number | null;
  readonly displayTier: DisplayTier;
  readonly active: boolean;
  readonly minConnectionMinutes: number;
  readonly transferFrictionMinutes: number;
  readonly openedYear: number | null;
  readonly closedYear: number | null;
}

export interface GroundBridgeSeed {
  readonly regionId: string;
  readonly airportId: string;
  readonly travelMinutes: number;
  readonly transitCost: number;
  readonly accessType: AccessType | null;
}

export interface AffinitySeed {
  readonly regionAId: string;
  readonly regionBId: string;
  readonly affinityMultiplier: number;
  readonly railCompetitionFactor: number | null;
  readonly oneWayShareOverride: number | null;
}

interface TimelineEventBase {
  readonly id: string;
  readonly year: number;
  readonly monthIndex: number;
  readonly targetId: string;
}

export type TimelineEvent =
  | (TimelineEventBase & {
      readonly targetType: 'region';
      readonly field: RegionEconomicField;
      readonly op: ArithmeticOp;
      readonly value: number;
    })
  | (TimelineEventBase & {
      readonly targetType: 'airport';
      readonly field: 'maxRunwayFt';
      readonly op: 'floor';
      readonly value: number;
    })
  | (TimelineEventBase & {
      readonly targetType: 'airport';
      readonly field: AirportFrictionField;
      readonly op: 'ceil';
      readonly value: number;
    })
  | (TimelineEventBase & {
      readonly targetType: 'airport';
      readonly field: 'active';
      readonly op: 'lifecycle';
      readonly value: boolean;
    })
  | (TimelineEventBase & {
      readonly targetType: 'bridge';
      readonly field: BridgeCostField;
      readonly op: 'ceil';
      readonly value: number;
    })
  | (TimelineEventBase & {
      readonly targetType: 'affinity';
      readonly field: 'affinityMultiplier';
      readonly op: 'mul';
      readonly value: number;
    })
  | (TimelineEventBase & {
      readonly targetType: 'affinity';
      readonly field: AffinityOptionalField;
      readonly op: 'set';
      readonly value: number | null;
    });

export interface WorldSeed {
  readonly datasetVersion: string;
  readonly asOf: string;
  readonly baseYear: number;
  readonly regions: readonly RegionSeed[];
  readonly airports: readonly AirportSeed[];
  readonly bridges: readonly GroundBridgeSeed[];
  readonly affinities: readonly AffinitySeed[];
  readonly timeline: readonly TimelineEvent[];
  readonly manufacturers: readonly ManufacturerSeed[];
  readonly aircraftModels: readonly AircraftModelSeed[];
}

export interface AirportDisplayMeta {
  readonly id: string;
  readonly iata: string | null;
  readonly icao: string | null;
  readonly name: string;
  readonly city: string;
  readonly countryCode: string;
  readonly elevationFt: number | null;
  readonly maxRunwayFt: number | null;
  readonly displayTier: DisplayTier;
  readonly openedYear: number | null;
  readonly closedYear: number | null;
}

export interface RegionDisplayMeta {
  readonly id: string;
  readonly name: string;
  readonly countryCode: string;
  readonly landmassId: string;
  readonly languageGroup: string;
}

export interface GroundBridgeDisplayMeta {
  readonly id: string;
  readonly regionId: string;
  readonly airportId: string;
  readonly accessType: AccessType | null;
}

export interface AirlineDisplayMeta {
  readonly id: string;
  readonly name: string;
  readonly iataCode: string;
  readonly colorHex: number;
}

export interface AttributionEntry {
  readonly id: string;
  readonly title: string;
  readonly source: string;
  readonly license: string;
  readonly summary: string;
}

export interface PreviewKpiBaseline {
  readonly cash: number;
  readonly profitLoss: number;
  readonly debt: number;
  readonly cargoTons: number;
}

export interface ScenarioSeed {
  readonly id: string;
  readonly name: string;
  readonly startYear: number;
  readonly startMonthIndex: number;
  readonly playerAirlineId: string;
  readonly eraConfig: Partial<EraConfig>;
  readonly alliances: readonly AllianceGroup[];
  readonly previewBaseline: PreviewKpiBaseline;
  readonly airlines: readonly AirlineDisplayMeta[];
  readonly flightEdges: readonly FlightEdge[];
  readonly brandMemories: readonly RegionalBrandMemory[];
}

export interface RegionDelta {
  readonly populationMul?: number;
  readonly populationAdd?: number;
  readonly gdpPerCapitaMul?: number;
  readonly gdpPerCapitaAdd?: number;
  readonly tourismAppealMul?: number;
  readonly tourismAppealAdd?: number;
  readonly businessIndexMul?: number;
  readonly businessIndexAdd?: number;
}

export interface AirportDelta {
  readonly maxRunwayFt?: number;
  readonly minConnectionMinutes?: number;
  readonly transferFrictionMinutes?: number;
  readonly activeOverride?: boolean;
}

export interface GroundBridgeDelta {
  readonly travelMinutes?: number;
  readonly transitCost?: number;
  readonly accessType?: AccessType;
}

export interface AffinityDelta {
  readonly affinityMultiplierMul?: number;
  readonly railCompetitionFactor?: number;
  readonly oneWayShareOverride?: number;
}

interface TimedWorldModifierBase {
  readonly id: string;
  readonly targetId: string;
  readonly expiresTurn: number;
}

export type TimedWorldModifier =
  | (TimedWorldModifierBase & {
      readonly targetType: 'region';
      readonly field: RegionEconomicField;
      readonly op: ArithmeticOp;
      readonly value: number;
    })
  | (TimedWorldModifierBase & {
      readonly targetType: 'country';
      readonly field: RegionEconomicField;
      readonly op: ArithmeticOp;
      readonly value: number;
    })
  | (TimedWorldModifierBase & {
      readonly targetType: 'airport';
      readonly field: AirportFrictionField;
      readonly op: ArithmeticOp;
      readonly value: number;
    })
  | (TimedWorldModifierBase & {
      readonly targetType: 'bridge';
      readonly field: BridgeCostField;
      readonly op: ArithmeticOp;
      readonly value: number;
    })
  | (TimedWorldModifierBase & {
      readonly targetType: 'affinity';
      readonly field: 'affinityMultiplier';
      readonly op: 'mul';
      readonly value: number;
    });

export interface CampaignWorldDelta {
  readonly regions: Readonly<Record<string, RegionDelta>>;
  readonly airports: Readonly<Record<string, AirportDelta>>;
  readonly bridges: Readonly<Record<string, GroundBridgeDelta>>;
  readonly affinities: Readonly<Record<string, AffinityDelta>>;
  readonly modifiers: readonly TimedWorldModifier[];
}

export interface ResolvedWorld {
  readonly asOf: string;
  readonly datasetVersion: string;
  readonly scenarioId: string;
  readonly startYear: number;
  readonly startMonthIndex: number;
  readonly playerAirlineId: string;
  readonly demandInput: DemandEngineInput;
  readonly airportsMeta: Readonly<Record<string, AirportDisplayMeta>>;
  readonly regionsMeta: Readonly<Record<string, RegionDisplayMeta>>;
  readonly bridgesMeta: Readonly<Record<string, GroundBridgeDisplayMeta>>;
  readonly airlinesMeta: Readonly<Record<string, AirlineDisplayMeta>>;
  readonly manufacturersById: Readonly<Record<string, ManufacturerSeed>>;
  readonly aircraftModelsById: Readonly<Record<string, AircraftModelSeed>>;
  readonly previewBaseline: PreviewKpiBaseline;
  readonly warnings: readonly string[];
}

export const EMPTY_WORLD_DELTA: CampaignWorldDelta = Object.freeze({
  regions: Object.freeze({}),
  airports: Object.freeze({}),
  bridges: Object.freeze({}),
  affinities: Object.freeze({}),
  modifiers: Object.freeze([]),
});

export function createEmptyWorldDelta(): CampaignWorldDelta {
  return {
    regions: {},
    airports: {},
    bridges: {},
    affinities: {},
    modifiers: [],
  };
}
