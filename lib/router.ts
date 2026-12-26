import { FRONTIER_BASELINE_PRICING, OPENROUTER_MODELS } from './models';
import { estimateTokens } from './tokenizer';
import {
  CfAigMetadata,
  ChatMessage,
  CostEstimateBreakdown,
  ModelProviderEngine,
  ModelUtilityCandidate,
  OpenRouterModel,
  RouterDecision,
  RoutingMode,
  RoutingPolicy,
  RoutingTaskType,
  UserTier,
} from './types';

export const COMPLEXITY_ESCALATION_THRESHOLD = 0.35;
export const OPENROUTER_CREDIT_FEE_MULTIPLIER = 1.055;

/**
 * Classifies the dominant task intent so QualityPrior(m, taskType) reflects task fit.
 */
export function inferTaskType(
  prompt: string,
  policy: RoutingPolicy = {}
): RoutingTaskType {
  const lower = prompt.toLowerCase();
  if (policy.deepResearch || /\b(cite|citation|research|compare|evidence|audit|verify|rag|bm25|rrf)\b/.test(lower)) {
    return 'research';
  }
  if (
    /```|=>|\bfunction\b|\binterface\b|\bselect\b.*\bfrom\b|\bconst\b|\bimport\b|\btypescript\b|\bsql\b|\bregex\b|\brefactor\b|\bdebug\b/.test(
      lower
    )
  ) {
    return 'coding';
  }
  if (
    /\b(prove|derive|theorem|equation|pareto|algorithm|complexity|big-o|tradeoff|architecture|optimize|math|matrix)\b/.test(
      lower
    ) ||
    /[∑∫√≤≥≠≈]|(\d+\s*[\^*/+-]\s*\d+)/.test(prompt)
  ) {
    return 'reasoning';
  }
  return 'general';
}

/**
 * Computes query complexity C(x) in [0, 1] using:
 * - prompt length
 * - code / math symbol and syntax density
 * - multi-turn conversation depth
 * - whether Deep Research or Agent mode is active
 */
export function computeComplexityScore(
  prompt: string,
  history: Array<Pick<ChatMessage, 'role' | 'content'>> = [],
  policy: RoutingPolicy = {}
): {
  score: number;
  breakdown: {
    lengthScore: number;
    codeMathDensity: number;
    turnDepthScore: number;
    modeBoost: number;
  };
} {
  const trimmed = (prompt || '').trim();
  if (!trimmed && !policy.deepResearch && !policy.agentMode && history.length === 0) {
    return {
      score: 0,
      breakdown: { lengthScore: 0, codeMathDensity: 0, turnDepthScore: 0, modeBoost: 0 },
    };
  }

  // 1. Prompt length component (saturates smoothly around 700 chars)
  const lengthScore = Math.min(1, trimmed.length / 700);

  // 2. Code / Math symbol & syntax density component
  const syntaxMatches =
    trimmed.match(/[{}\[\]()<>=+/*^%|\\;`]|->|=>|::|&&|\|\|/g)?.length ?? 0;
  const technicalTerms =
    trimmed.match(
      /\b(async|await|function|class|interface|const|let|type|sql|select|join|index|algorithm|complexity|pareto|theorem|integral|derivative|proof|schema|webhook|cryptography|vector|bm25|rrf|token|latency)\b/gi
    )?.length ?? 0;
  const wordCount = Math.max(1, trimmed.split(/\s+/).filter(Boolean).length);
  const rawDensity = (syntaxMatches * 0.65 + technicalTerms * 1.4) / Math.max(6, wordCount);
  const codeMathDensity = Math.min(1, rawDensity * 1.1);

  // 3. Multi-turn depth component (saturates at 10 turns)
  const validTurns = Array.isArray(history) ? history.length : 0;
  const turnDepthScore = Math.min(1, validTurns / 10);

  // 4. Mode boost for Deep Research or Agent Studio orchestration
  const modeBoost =
    (policy.deepResearch ? 0.32 : 0) + (policy.agentMode ? 0.22 : 0);

  // Weighted linear combination clamped cleanly into [0, 1]
  const rawScore =
    0.28 * lengthScore +
    0.37 * codeMathDensity +
    0.15 * turnDepthScore +
    modeBoost;

  const score = Math.round(Math.max(0, Math.min(1, rawScore)) * 1000) / 1000;

  return {
    score,
    breakdown: {
      lengthScore: Math.round(lengthScore * 1000) / 1000,
      codeMathDensity: Math.round(codeMathDensity * 1000) / 1000,
      turnDepthScore: Math.round(turnDepthScore * 1000) / 1000,
      modeBoost: Math.round(Math.min(1, modeBoost) * 1000) / 1000,
    },
  };
}

/**
 * Evaluates Pareto utility:
 *   U(m, x) = QualityPrior(m, taskType) - lambda * NormalizedCost(m) - beta * LatencyPenalty(m)
 */
export function computeParetoUtility(params: {
  model: OpenRouterModel;
  taskType: RoutingTaskType;
  lambda: number;
  beta: number;
}): number {
  const qualityPrior = params.model.qualityPriors[params.taskType] ?? params.model.qualityPriors.general;
  const utility =
    qualityPrior -
    params.lambda * params.model.normalizedCost -
    params.beta * params.model.latencyPenalty;
  return Math.round(utility * 10000) / 10000;
}

/**
 * Estimates thinkingTokens, outputTokens, single-run USD cost, and Cost-per-1k-Runs
 * compared against the Frontier Baseline (Claude Sonnet / GPT-4o class).
 */
export function estimateThinkingAndCost(params: {
  model: OpenRouterModel;
  prompt: string;
  history?: Array<Pick<ChatMessage, 'role' | 'content'>>;
  complexityScore: number;
  routingMode: RoutingMode;
  estimatedOutputTokens?: number;
}): CostEstimateBreakdown {
  const historyTokens = (params.history || []).reduce(
    (sum, m) => sum + estimateTokens(m.content || ''),
    0
  );
  const promptTokens = estimateTokens(params.prompt || '');
  const inputTokens = Math.max(120, promptTokens + historyTokens);

  const safeComplexity = Number.isFinite(params.complexityScore)
    ? Math.max(0, Math.min(1, params.complexityScore))
    : 0.25;

  const baseOutput =
    typeof params.estimatedOutputTokens === 'number' &&
    Number.isFinite(params.estimatedOutputTokens) &&
    params.estimatedOutputTokens > 0
      ? Math.round(params.estimatedOutputTokens)
      : Math.round(280 + safeComplexity * 520);

  const outputTokens = Math.max(64, Math.min(8192, baseOutput));

  let thinkingTokens = 0;
  if (params.model.supportsThinking) {
    const modeMultiplier =
      params.routingMode === 'cost' ? 0.35 : params.routingMode === 'quality' ? 1.45 : 0.85;
    thinkingTokens = Math.round((160 + safeComplexity * 960) * modeMultiplier);
  }

  const thinkingRate = params.model.thinkingCostPer1MUsd ?? params.model.outputCostPer1MUsd;
  const rawRunCostUsd =
    (inputTokens / 1_000_000) * params.model.inputCostPer1MUsd +
    (outputTokens / 1_000_000) * params.model.outputCostPer1MUsd +
    (thinkingTokens / 1_000_000) * thinkingRate;
  const feeMultiplier =
    params.model.engine === 'openrouter' ? OPENROUTER_CREDIT_FEE_MULTIPLIER : 1.0;
  const runCostUsd = rawRunCostUsd * feeMultiplier;

  // Frontier baseline assumes frontier thinking + output pricing
  const frontierThinkingTokens = Math.max(thinkingTokens, Math.round(240 + safeComplexity * 900));
  const frontierBaselineRunCostUsd =
    (inputTokens / 1_000_000) * FRONTIER_BASELINE_PRICING.inputCostPer1MUsd +
    (outputTokens / 1_000_000) * FRONTIER_BASELINE_PRICING.outputCostPer1MUsd +
    (frontierThinkingTokens / 1_000_000) * FRONTIER_BASELINE_PRICING.thinkingCostPer1MUsd;

  const safeRunCost = Number.isFinite(runCostUsd) ? Math.max(0, runCostUsd) : 0;
  const safeFrontierCost =
    Number.isFinite(frontierBaselineRunCostUsd) && frontierBaselineRunCostUsd > 0
      ? frontierBaselineRunCostUsd
      : 0.0001;

  const costPer1kRunsUsd = Math.round(safeRunCost * 1000 * 100) / 100;
  const frontierCostPer1kRunsUsd = Math.round(safeFrontierCost * 1000 * 100) / 100;
  const savingsPer1kRunsUsd = Math.max(
    0,
    Math.round((frontierCostPer1kRunsUsd - costPer1kRunsUsd) * 100) / 100
  );
  const savingsPercent =
    frontierCostPer1kRunsUsd > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(((frontierCostPer1kRunsUsd - costPer1kRunsUsd) / frontierCostPer1kRunsUsd) * 1000) / 10
          )
        )
      : 0;

  return {
    inputTokens,
    thinkingTokens,
    outputTokens,
    runCostUsd: Math.round(safeRunCost * 1_000_000) / 1_000_000,
    frontierBaselineRunCostUsd: Math.round(safeFrontierCost * 1_000_000) / 1_000_000,
    costPer1kRunsUsd,
    frontierCostPer1kRunsUsd,
    savingsPer1kRunsUsd,
    savingsPercent,
  };
}

/**
 * Computes actual billed USD cost from post-stream provider usage counts,
 * including the 1.055x OpenRouter credit purchase fee multiplier.
 */
export function calculateActualRunCostUsd(params: {
  model: OpenRouterModel;
  promptTokens: number;
  completionTokens: number;
  thinkingTokens?: number;
}): number {
  const inputTokens = Number.isFinite(params.promptTokens) ? Math.max(0, params.promptTokens) : 0;
  const outputTokens = Number.isFinite(params.completionTokens)
    ? Math.max(0, params.completionTokens)
    : 0;
  const thinkingTokens =
    typeof params.thinkingTokens === 'number' && Number.isFinite(params.thinkingTokens)
      ? Math.max(0, params.thinkingTokens)
      : 0;
  const thinkingRate = params.model.thinkingCostPer1MUsd ?? params.model.outputCostPer1MUsd;
  const rawCost =
    (inputTokens / 1_000_000) * params.model.inputCostPer1MUsd +
    (outputTokens / 1_000_000) * params.model.outputCostPer1MUsd +
    (thinkingTokens / 1_000_000) * thinkingRate;
  const multiplier =
    params.model.engine === 'openrouter' ? OPENROUTER_CREDIT_FEE_MULTIPLIER : 1.0;
  const finalCost = rawCost * multiplier;
  return Number.isFinite(finalCost) ? Math.round(Math.max(0, finalCost) * 1_000_000) / 1_000_000 : 0;
}

/**
 * Cost-Aware Quality Router (`cost` | `balanced` | `quality`) with Observe Mode dry-run
 * and deterministic fallback chains across Gemini and OpenRouter models.
 */
export function routeModel(
  prompt: string,
  history: Array<Pick<ChatMessage, 'role' | 'content'>> = [],
  policy: RoutingPolicy = {}
): RouterDecision {
  const routingMode: RoutingMode =
    policy.routingMode === 'cost' || policy.routingMode === 'quality'
      ? policy.routingMode
      : 'balanced';
  const observeOnly = Boolean(policy.observeOnly);
  const freeTierOnly = policy.freeTierOnly ?? true;
  const excluded = new Set(policy.excludeModelIds || []);
  const taskType = inferTaskType(prompt, policy);
  const { score: complexityScore, breakdown } = computeComplexityScore(prompt, history, policy);
  const escalated =
    routingMode === 'quality'
      ? complexityScore >= 0.2
      : routingMode === 'cost'
      ? complexityScore >= 0.65
      : complexityScore >= COMPLEXITY_ESCALATION_THRESHOLD;

  // Dynamic trade-off weights driven by routingMode
  const defaultLambda =
    routingMode === 'cost' ? 0.95 : routingMode === 'quality' ? 0.08 : 0.45;
  const defaultBeta =
    routingMode === 'cost'
      ? 0.45
      : routingMode === 'quality'
      ? 0.1
      : escalated
      ? 0.14
      : 0.55;

  const baseLambda =
    typeof policy.lambda === 'number' && Number.isFinite(policy.lambda)
      ? Math.max(0, policy.lambda)
      : defaultLambda;
  const baseBeta =
    typeof policy.beta === 'number' && Number.isFinite(policy.beta)
      ? Math.max(0, policy.beta)
      : defaultBeta;

  // Filter candidate models by free-tier policy and HTTP 429 exclusion list
  let pool = OPENROUTER_MODELS.filter((m) => (freeTierOnly ? m.isFree : true) && !excluded.has(m.id));
  if (pool.length === 0) {
    pool = OPENROUTER_MODELS.filter((m) => (freeTierOnly ? m.isFree : true));
  }

  // Cascade tier gating
  const tierCandidates = pool.filter((m) => {
    if (routingMode === 'cost') {
      return m.routingTier === 'fast-open-weight' || m.normalizedCost === 0;
    }
    if (routingMode === 'quality' && !freeTierOnly) {
      return m.routingTier !== 'fast-open-weight';
    }
    return escalated ? m.routingTier !== 'fast-open-weight' : m.routingTier === 'fast-open-weight';
  });
  const activePool = tierCandidates.length > 0 ? tierCandidates : pool;

  const scoreCandidate = (m: OpenRouterModel): ModelUtilityCandidate => {
    const qualityPrior = m.qualityPriors[taskType] ?? m.qualityPriors.general;
    const utilityScore = computeParetoUtility({
      model: m,
      taskType,
      lambda: baseLambda,
      beta: baseBeta,
    });
    return {
      modelId: m.id,
      modelName: m.name,
      engine: m.engine,
      isFree: m.isFree,
      tier: m.routingTier,
      qualityPrior,
      normalizedCost: m.normalizedCost,
      latencyPenalty: m.latencyPenalty,
      utilityScore,
    };
  };

  const rankedTierCandidates = activePool.map(scoreCandidate).sort((a, b) => b.utilityScore - a.utilityScore);
  const allRanked = pool.map(scoreCandidate).sort((a, b) => b.utilityScore - a.utilityScore);

  const winnerCandidate = rankedTierCandidates[0] || allRanked[0];
  const selectedModel =
    OPENROUTER_MODELS.find((m) => m.id === winnerCandidate.modelId) || OPENROUTER_MODELS[0];

  const seen = new Set(rankedTierCandidates.map((c) => c.modelId));
  const rankedCandidates = [
    ...rankedTierCandidates,
    ...allRanked.filter((c) => !seen.has(c.modelId)),
  ];

  // Deterministic cross-provider fallback chain (Gemini <-> OpenRouter)
  const fallbackChain = rankedCandidates.slice(0, 4).map((c) => c.modelId);

  const costEstimate = estimateThinkingAndCost({
    model: selectedModel,
    prompt,
    history,
    complexityScore,
    routingMode,
    estimatedOutputTokens: policy.estimatedOutputTokens,
  });

  const failoverNote =
    excluded.size > 0
      ? ` Failover avoided ${excluded.size} rate-limited model(s).`
      : '';
  const observePrefix = observeOnly ? '[Observe Dry-Run] ' : '';

  const reason = `${observePrefix}Mode=${routingMode} · C(x)=${complexityScore.toFixed(2)} (${taskType}) -> ${selectedModel.name} [${selectedModel.engine}] (U=${winnerCandidate.utilityScore.toFixed(3)}, λ=${baseLambda.toFixed(2)}, β=${baseBeta.toFixed(2)}).${failoverNote}`;

  return {
    selectedModel,
    routingMode,
    observeOnly,
    complexityScore,
    escalated,
    taskType,
    utilityScore: winnerCandidate.utilityScore,
    reason,
    fallbackChain,
    costEstimate,
    complexityBreakdown: breakdown,
    rankedCandidates,
  };
}

/**
 * Builds structured `cf-aig-metadata` header payload (strictly <= 10 keys and <= 12 KB).
 */
export function buildCfAigMetadata(params: {
  tenantId: string;
  userId: string;
  tier: UserTier;
  routingMode: RoutingMode;
  engine: ModelProviderEngine | 'simulator';
  sessionId: string;
  projectId: string;
  requestSource: 'pro-chat' | 'agent-studio' | 'learning-lab';
  costCapUsd: number;
  environment?: string;
}): { metadata: CfAigMetadata; headerValue: string } {
  const safeCap = Number.isFinite(params.costCapUsd) ? Math.max(0, params.costCapUsd) : 0.10;
  const metadata: CfAigMetadata = {
    tenantId: String(params.tenantId || 'public-sandbox').slice(0, 64),
    userId: String(params.userId || 'anonymous').slice(0, 64),
    tier: params.tier,
    routingMode: params.routingMode,
    engine: params.engine,
    sessionId: String(params.sessionId || 'ephemeral').slice(0, 64),
    projectId: String(params.projectId || 'default').slice(0, 64),
    environment: String(
      params.environment || process.env.NODE_ENV || 'development'
    ).slice(0, 32),
    requestSource: params.requestSource,
    costCapUsd: safeCap.toFixed(4),
  };

  let headerValue = JSON.stringify(metadata);
  if (Buffer.byteLength(headerValue, 'utf8') > 12 * 1024) {
    headerValue = headerValue.slice(0, 12 * 1024);
  }
  return { metadata, headerValue };
}
