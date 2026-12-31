export {
  CURRENT_SCHEMA_VERSION,
  MAX_AIRLINES,
  MAX_BACKLOG_MODELS,
  MAX_CABIN_TEMPLATES,
  MAX_DELTA_ENTRIES_PER_MAP,
  MAX_FLEET_AIRFRAMES,
  MAX_ROUTE_ASSIGNMENTS,
  MAX_TIMED_MODIFIERS,
  MAX_UINT32,
  campaignWorldDeltaSchema,
  fleetStateSchema,
  saveEnvelopeSchema,
  simulationStateSchema,
} from '@/persistence/schema';
export type {
  DeserializeResult,
  LoadResult,
  PersistenceResult,
  SaveEnvelope,
  StorageActionResult,
} from '@/persistence/schema';
export { migrateEnvelope, productionMigrations } from '@/persistence/migrations';
export type { MigrationRegistry, MigrationStep } from '@/persistence/migrations';
export {
  SAVE_STORAGE_KEY,
  clearSave,
  deserializeSave,
  loadSave,
  saveGame,
  serializeSave,
} from '@/persistence/storage';
export type { StorageLike } from '@/persistence/storage';
