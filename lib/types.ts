export type ModuleId =
  | 'learning-lab'
  | 'pro-chat'
  | 'app-builder'
  | 'agent-studio'
  | 'access-billing';

export type GroundingMode = 'strict-grounded' | 'creative';

export type ProxyMode = 'backend-proxy' | 'byok-memory';

export type UserTier = 'Free' | 'Pro' | 'Builder';

export type BillingProvider = 'stripe' | 'paddle' | 'polar';

export type RoutingTaskType = 'general' | 'coding' | 'reasoning' | 'research';

export type RoutingTier = 'fast-open-weight' | 'reasoning-open-weight' | 'paid-frontier';

export type RoutingMode = 'cost' | 'balanced' | 'quality';

export type ModelProviderEngine = 'gemini' | 'openrouter';

export interface OpenRouterModel {
  id: string;
  name: string;
  provider: string;
  engine: ModelProviderEngine;
  contextWindow: number;
  isFree: boolean;
  tierLabel: string;
  specialty: string;
  routingTier: RoutingTier;
  normalizedCost: number;
  latencyPenalty: number;
  inputCostPer1MUsd: number;
  outputCostPer1MUsd: number;
  thinkingCostPer1MUsd?: number;
  supportsThinking?: boolean;
  qualityPriors: Record<RoutingTaskType, number>;
}

export interface RoutingPolicy {
  lambda?: number;
  beta?: number;
  routingMode?: RoutingMode;
  observeOnly?: boolean;
  freeTierOnly?: boolean;
  deepResearch?: boolean;
  agentMode?: boolean;
  excludeModelIds?: string[];
  preferredModelId?: string;
  estimatedOutputTokens?: number;
}

export interface ModelUtilityCandidate {
  modelId: string;
  modelName: string;
  engine: ModelProviderEngine;
  isFree: boolean;
  tier: RoutingTier;
  qualityPrior: number;
  normalizedCost: number;
  latencyPenalty: number;
  utilityScore: number;
}

export interface CostEstimateBreakdown {
  inputTokens: number;
  thinkingTokens: number;
  outputTokens: number;
  runCostUsd: number;
  frontierBaselineRunCostUsd: number;
  costPer1kRunsUsd: number;
  frontierCostPer1kRunsUsd: number;
  savingsPer1kRunsUsd: number;
  savingsPercent: number;
}

export interface RouterDecision {
  selectedModel: OpenRouterModel;
  routingMode: RoutingMode;
  observeOnly: boolean;
  complexityScore: number;
  escalated: boolean;
  taskType: RoutingTaskType;
  utilityScore: number;
  reason: string;
  fallbackChain: string[];
  costEstimate: CostEstimateBreakdown;
  complexityBreakdown: {
    lengthScore: number;
    codeMathDensity: number;
    turnDepthScore: number;
    modeBoost: number;
  };
  rankedCandidates: ModelUtilityCandidate[];
}

export interface CfAigMetadata {
  tenantId: string;
  userId: string;
  tier: UserTier;
  routingMode: RoutingMode;
  engine: ModelProviderEngine | 'simulator';
  sessionId: string;
  projectId: string;
  environment: string;
  requestSource: 'pro-chat' | 'agent-studio' | 'learning-lab';
  costCapUsd: string;
}

export interface CitationSource {
  id: string;
  chunkId?: string;
  index: number;
  title: string;
  snippet: string;
  origin: 'rag-chunk' | 'research-source';
  score: number;
  bm25Rank?: number | null;
  bm25Score?: number;
  semanticRank?: number | null;
  semanticScore?: number;
  rrfScore?: number;
  sectionHeader?: string;
}

export interface GroundingGateResult {
  confidenceScore: number;
  supportedCount: number;
  totalClaims: number;
  unverifiedClaims: string[];
  annotatedText: string;
}

export interface ChatMessage {
  id: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  createdAt: string;
  modelId?: string;
  tokensEstimated?: number;
  citations?: CitationSource[];
  unverifiedGaps?: string[];
  groundingMode?: GroundingMode;
  routerDecision?: RouterDecision;
  groundingGate?: GroundingGateResult;
}

export interface ChatBranch {
  id: string;
  name: string;
  parentMessageId?: string;
  messages: ChatMessage[];
}

export interface KnowledgeChunk {
  id: string;
  workspaceId: string;
  sourceName: string;
  sectionSummary?: string;
  content: string;
  tokensEstimated: number;
  createdAt: string;
}

export interface PromptSnapshot {
  id: string;
  label: string;
  systemPrompt: string;
  temperature: number;
  createdAt: string;
}

export interface AgentConfig {
  schemaVersion: '1.0';
  id: string;
  name: string;
  role: string;
  model: string;
  systemPrompt: string;
  temperature: number;
  groundingMode: GroundingMode;
  tools: string[];
  guardrails: string[];
}

export interface EvalCase {
  id: string;
  prompt: string;
  expectedKeywords: string[];
  mustCiteOrDecline: boolean;
}

export interface EvalVariantResult {
  label: string;
  response: string;
  groundingScore: number;
  keywordScore: number;
  toneScore: number;
  overallScore: number;
  latencyMs: number;
}

export interface EvalRunResult {
  caseId: string;
  prompt: string;
  variantA: EvalVariantResult;
  variantB: EvalVariantResult;
}

export interface AppFile {
  path: string;
  language: 'html' | 'css' | 'javascript' | 'json';
  content: string;
}

export interface AppVersion {
  id: string;
  label: string;
  prompt: string;
  createdAt: string;
  files: AppFile[];
}

export interface Workspace {
  id: string;
  name: string;
  domain: 'Coding' | 'Research' | 'Music & Creative' | 'Business' | 'Custom';
  description: string;
  pinnedSystemPrompt: string;
  groundingMode: GroundingMode;
  temperature: number;
  selectedModelId: string;
  customModelId: string;
  autoCascadeRouting?: boolean;
  routingMode?: RoutingMode;
  maxTokenBudget: number;
  branches: ChatBranch[];
  activeBranchId: string;
  knowledgeChunks: KnowledgeChunk[];
  activeAgent: AgentConfig;
  promptSnapshots: PromptSnapshot[];
  tokensUsed: number;
}

export interface TokenChunk {
  index: number;
  text: string;
  tokenId: number;
}

export interface ContextBudgetSummary {
  systemTokens: number;
  ragTokens: number;
  historyTokens: number;
  totalTokens: number;
  maxBudget: number;
  utilizationPercent: number;
  messageCount: number;
  activeChunkCount: number;
}

export interface UserAccount {
  id: string;
  email: string;
  name: string;
  role: UserTier;
  tokensUsedThisCycle: number;
  monthlyTokenQuota: number;
  spendUsedUsd: number;
  spendCapUsd: number;
  createdAt: string;
}

export interface TelemetryEventRecord {
  id: string;
  userId?: string;
  workspaceId: string;
  modelId: string;
  provider: string;
  routingMode: RoutingMode;
  latencyMs: number;
  tokensPerSec: number;
  promptTokens: number;
  completionTokens: number;
  thinkingTokens: number;
  costUsd: number;
  frontierBaselineUsd: number;
  savedUsd: number;
  statusCode: number;
  isSyntheticDemo?: boolean;
  createdAt: string;
}

export interface TelemetrySummary {
  totalRequests: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgTokensPerSec: number;
  errorRatePercent: number;
  totalCostUsd: number;
  totalFrontierBaselineUsd: number;
  totalSavedUsd: number;
  savingsPercent: number;
  isSyntheticDemo: boolean;
  modeBreakdown: Array<{
    mode: RoutingMode;
    requests: number;
    avgLatencyMs: number;
    savedUsd: number;
  }>;
  recentEvents: TelemetryEventRecord[];
}

export interface SandboxPreviewRecord {
  id: string;
  title: string;
  files: AppFile[];
  workspaceId?: string;
  createdBy?: string | null;
  createdAt: string;
}
