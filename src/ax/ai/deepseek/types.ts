/**
 * DeepSeek: Models for text generation
 */
export enum AxAIDeepSeekModel {
  /** Served by DeepSeek-V4.1-Flash-1214 (text and vision). */
  DeepSeekFlash = 'deepseek-flash',
  /** @deprecated Use DeepSeekFlash. */
  DeepSeekV4Flash = 'deepseek-v4-flash',
  /** @deprecated Use DeepSeekFlash. */
  DeepSeekV4FlashVisionExp = 'deepseek-v4-flash-vision-exp',
  DeepSeekV4Pro = 'deepseek-v4-pro',
  /** @deprecated Use DeepSeekFlash. DeepSeek will remove this alias on 2026-07-24. */
  DeepSeekChat = 'deepseek-chat',
  /** @deprecated Use DeepSeekFlash or DeepSeekV4Pro. */
  DeepSeekCoder = 'deepseek-coder',
  /** @deprecated Use DeepSeekFlash with thinking enabled. DeepSeek will remove this alias on 2026-07-24. */
  DeepSeekReasoner = 'deepseek-reasoner',
}
