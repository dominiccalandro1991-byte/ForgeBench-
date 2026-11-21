import { OPENROUTER_MODELS } from './models';
import {
  ChatMessage,
  ModelUtilityCandidate,
  OpenRouterModel,
  RouterDecision,
  RoutingPolicy,
  RoutingTaskType,
} from './types';

export const COMPLEXITY_ESCALATION_THRESHOLD = 0.35;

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
 * Pareto-Optimal Cascade Router (RouteLLM-inspired).
 * - Scores complexity C(x) in [0, 1]
 * - C(x) < 0.35 -> routes to fast free open-weight models (beta boosted for low latency)
 * - C(x) >= 0.35 -> escalates to stronger reasoning/coding models
 * - Automatically fails over to the next highest-U(m, x) model when excludeModelIds is provided (e.g. on HTTP 429)
 */
export function routeModel(
  prompt: string,
  history: Array<Pick<ChatMessage, 'role' | 'content'>> = [],
  policy: RoutingPolicy = {}
): RouterDecision {
  const freeTierOnly = policy.freeTierOnly ?? true;
  const excluded = new Set(policy.excludeModelIds || []);
  const taskType = inferTaskType(prompt, policy);
  const { score: complexityScore, breakdown } = computeComplexityScore(prompt, history, policy);
  const escalated = complexityScore >= COMPLEXITY_ESCALATION_THRESHOLD;

  // Dynamic trade-off weights:
  // Low-complexity requests prioritize latency (higher beta), high-complexity requests prioritize quality (lower beta).
  const baseLambda =
    typeof policy.lambda === 'number' && Number.isFinite(policy.lambda)
      ? Math.max(0, policy.lambda)
      : 0.45;
  const baseBeta =
    typeof policy.beta === 'number' && Number.isFinite(policy.beta)
      ? Math.max(0, policy.beta)
      : escalated
      ? 0.14
      : 0.55;

  // Filter candidate models by free-tier policy and HTTP 429 exclusion list
  let pool = OPENROUTER_MODELS.filter((m) => (freeTierOnly ? m.isFree : true) && !excluded.has(m.id));
  if (pool.length === 0) {
    // Graceful recovery if all free models were exhausted in a single cascade chain
    pool = OPENROUTER_MODELS.filter((m) => (freeTierOnly ? m.isFree : true));
  }

  // Cascade tier gating:
  // When C(x) < 0.35, prefer fast-open-weight tier if available in pool.
  // When C(x) >= 0.35, escalate to reasoning-open-weight (or paid-frontier if permitted).
  const tierCandidates = pool.filter((m) =>
    escalated ? m.routingTier !== 'fast-open-weight' : m.routingTier === 'fast-open-weight'
  );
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
      isFree: m.isFree,
      tier: m.routingTier,
      qualityPrior,
      normalizedCost: m.normalizedCost,
      latencyPenalty: m.latencyPenalty,
      utilityScore,
    };
  };

  // Rank all eligible pool models by U(m, x) while selecting the top candidate in the cascade tier
  const rankedTierCandidates = activePool.map(scoreCandidate).sort((a, b) => b.utilityScore - a.utilityScore);
  const allRanked = pool.map(scoreCandidate).sort((a, b) => b.utilityScore - a.utilityScore);

  const winnerCandidate = rankedTierCandidates[0] || allRanked[0];
  const selectedModel =
    OPENROUTER_MODELS.find((m) => m.id === winnerCandidate.modelId) || OPENROUTER_MODELS[0];

  // Merge ranked candidates putting cascade tier candidates first in order, followed by remaining pool
  const seen = new Set(rankedTierCandidates.map((c) => c.modelId));
  const rankedCandidates = [
    ...rankedTierCandidates,
    ...allRanked.filter((c) => !seen.has(c.modelId)),
  ];

  const failoverNote =
    excluded.size > 0
      ? ` Failover avoided ${excluded.size} rate-limited model(s).`
      : '';

  const reason = escalated
    ? `Escalated (C(x)=${complexityScore.toFixed(2)} >= 0.35, task=${taskType}) to ${selectedModel.name} with max U=${winnerCandidate.utilityScore.toFixed(3)} (λ=${baseLambda.toFixed(2)}, β=${baseBeta.toFixed(2)}).${failoverNote}`
    : `Fast path (C(x)=${complexityScore.toFixed(2)} < 0.35, task=${taskType}) routed to ${selectedModel.name} with max U=${winnerCandidate.utilityScore.toFixed(3)} (λ=${baseLambda.toFixed(2)}, β=${baseBeta.toFixed(2)}).${failoverNote}`;

  return {
    selectedModel,
    complexityScore,
    escalated,
    taskType,
    utilityScore: winnerCandidate.utilityScore,
    reason,
    complexityBreakdown: breakdown,
    rankedCandidates,
  };
}
