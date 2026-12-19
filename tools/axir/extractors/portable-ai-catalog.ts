import {
  type AxAIModelCatalogOptions,
  axGetSupportedAIModels,
} from '../../../src/ax/ai/catalog.js';

/** Provider/model transports implemented by TypeScript only. */
export const getPortableAIModels = (options?: AxAIModelCatalogOptions) =>
  axGetSupportedAIModels(options)
    .filter((provider) => provider.name !== 'chrome-ai')
    .map((provider) =>
      provider.name === 'google-gemini'
        ? {
            ...provider,
            // Live Interactions requires a persistent session transport.
            // Keep the generated catalogs accurate until the AxIR port lands.
            models: provider.models.filter(
              (model) =>
                model.name !== 'gemini-live-1' &&
                model.name !== 'gemini-live-duplex-1'
            ),
          }
        : provider
    );
