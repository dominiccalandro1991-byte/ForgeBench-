import { OpenRouterModel } from './types';

export const OPENROUTER_MODELS: OpenRouterModel[] = [
  {
    id: 'mistralai/mistral-small-3.1-24b-instruct:free',
    name: 'Mistral Small 3.1 24B',
    provider: 'Mistral / OpenRouter Free',
    contextWindow: 96000,
    isFree: true,
    tierLabel: 'Free Open-Weight',
    specialty: 'Fast low-latency tool calling and summarization',
    routingTier: 'fast-open-weight',
    normalizedCost: 0.0,
    latencyPenalty: 0.14,
    qualityPriors: {
      general: 0.80,
      coding: 0.72,
      reasoning: 0.68,
      research: 0.73,
    },
  },
  {
    id: 'google/gemma-3-27b-it:free',
    name: 'Gemma 3 27B IT',
    provider: 'Google / OpenRouter Free',
    contextWindow: 96000,
    isFree: true,
    tierLabel: 'Free Open-Weight',
    specialty: 'Compact open-weight instruction tuning and RAG synthesis',
    routingTier: 'fast-open-weight',
    normalizedCost: 0.0,
    latencyPenalty: 0.18,
    qualityPriors: {
      general: 0.82,
      coding: 0.74,
      reasoning: 0.71,
      research: 0.77,
    },
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    name: 'Llama 3.3 70B Instruct',
    provider: 'Meta / OpenRouter Free',
    contextWindow: 131072,
    isFree: true,
    tierLabel: 'Free Open-Weight',
    specialty: 'General reasoning, instruction following, grounded synthesis',
    routingTier: 'reasoning-open-weight',
    normalizedCost: 0.0,
    latencyPenalty: 0.36,
    qualityPriors: {
      general: 0.90,
      coding: 0.86,
      reasoning: 0.87,
      research: 0.91,
    },
  },
  {
    id: 'qwen/qwen-2.5-72b-instruct:free',
    name: 'Qwen 2.5 72B Instruct',
    provider: 'Alibaba / OpenRouter Free',
    contextWindow: 32768,
    isFree: true,
    tierLabel: 'Free Open-Weight',
    specialty: 'Structured JSON, coding, multilingual precision',
    routingTier: 'reasoning-open-weight',
    normalizedCost: 0.0,
    latencyPenalty: 0.40,
    qualityPriors: {
      general: 0.88,
      coding: 0.94,
      reasoning: 0.88,
      research: 0.87,
    },
  },
  {
    id: 'deepseek/deepseek-r1:free',
    name: 'DeepSeek R1',
    provider: 'DeepSeek / OpenRouter Free',
    contextWindow: 65536,
    isFree: true,
    tierLabel: 'Free Open-Weight',
    specialty: 'Step-by-step analytical reasoning and verification',
    routingTier: 'reasoning-open-weight',
    normalizedCost: 0.0,
    latencyPenalty: 0.56,
    qualityPriors: {
      general: 0.89,
      coding: 0.93,
      reasoning: 0.97,
      research: 0.95,
    },
  },
  {
    id: 'anthropic/claude-3.7-sonnet',
    name: 'Claude 3.7 Sonnet',
    provider: 'Anthropic / Paid Tier',
    contextWindow: 200000,
    isFree: false,
    tierLabel: 'Paid Frontier',
    specialty: 'Complex architecture, long-context code refactoring',
    routingTier: 'paid-frontier',
    normalizedCost: 0.85,
    latencyPenalty: 0.45,
    qualityPriors: {
      general: 0.96,
      coding: 0.98,
      reasoning: 0.97,
      research: 0.96,
    },
  },
  {
    id: 'openai/gpt-4o',
    name: 'GPT-4o',
    provider: 'OpenAI / Paid Tier',
    contextWindow: 128000,
    isFree: false,
    tierLabel: 'Paid Frontier',
    specialty: 'General multi-modal and structured output tasks',
    routingTier: 'paid-frontier',
    normalizedCost: 0.90,
    latencyPenalty: 0.35,
    qualityPriors: {
      general: 0.95,
      coding: 0.94,
      reasoning: 0.94,
      research: 0.94,
    },
  },
];

export function getModelById(modelId: string): OpenRouterModel | undefined {
  return OPENROUTER_MODELS.find((m) => m.id === modelId);
}

export function getNextFallbackFreeModel(currentModelId: string): OpenRouterModel {
  const freeModels = OPENROUTER_MODELS.filter((m) => m.isFree);
  const currentIdx = freeModels.findIndex((m) => m.id === currentModelId);
  if (currentIdx === -1) return freeModels[0];
  return freeModels[(currentIdx + 1) % freeModels.length];
}
