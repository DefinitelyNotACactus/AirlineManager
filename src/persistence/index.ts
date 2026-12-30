export {
  CURRENT_SCHEMA_VERSION,
  MAX_DELTA_ENTRIES_PER_MAP,
  MAX_TIMED_MODIFIERS,
  MAX_UINT32,
  campaignWorldDeltaSchema,
  saveEnvelopeSchema,
  saveEnvelopeV1Schema,
  simulationStateSchema,
  simulationStateV1Schema,
} from '@/persistence/schema';
export type {
  DeserializeResult,
  LoadResult,
  PersistenceResult,
  SaveEnvelope,
  StorageActionResult,
} from '@/persistence/schema';
export { migrateEnvelope, migrateV1ToV2, productionMigrations } from '@/persistence/migrations';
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
