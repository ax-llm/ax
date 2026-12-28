import {
  type AxAIModelCatalogOptions,
  axGetSupportedAIModels,
} from '../../../src/ax/ai/catalog.js';

/** Provider/model transports implemented by TypeScript only. */
export const getPortableAIModels = (options?: AxAIModelCatalogOptions) =>
  axGetSupportedAIModels(options).filter(
    (provider) => provider.name !== 'chrome-ai'
  );
