export {
  TABULAR_SCHEMA_VERSION,
  decodeTable,
  encodeTable,
  type DataResult,
  type TabularFile,
} from '@/data/tabular';
export {
  decodeManifest,
  decodeScenarioSeed,
  decodeWorldSeed,
  encodeScenarioSeed,
  encodeWorldSeed,
  type DatasetManifest,
  type EncodedScenarioFiles,
  type EncodedScenarioSingleton,
  type EncodedWorldFiles,
  type LoadedWorldDataset,
  type RawDatasetFiles,
  type RawScenarioFiles,
  type RawWorldFiles,
  type ScenarioFileMap,
  type WorldFileMap,
  type WorldSeedMeta,
} from '@/data/codecs';
export { parseWorldDataset } from '@/data/parseDataset';
export {
  fetchWorldDataset,
  type FetchLike,
  type FetchWorldDatasetOptions,
} from '@/data/fetchDataset';
