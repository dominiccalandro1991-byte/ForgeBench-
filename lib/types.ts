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

export interface OpenRouterModel {
  id: string;
  name: string;
  provider: string;
  contextWindow: number;
  isFree: boolean;
  tierLabel: string;
  specialty: string;
  routingTier: RoutingTier;
  normalizedCost: number;
  latencyPenalty: number;
  qualityPriors: Record<RoutingTaskType, number>;
}

export interface RoutingPolicy {
  lambda?: number;
  beta?: number;
  freeTierOnly?: boolean;
  deepResearch?: boolean;
  agentMode?: boolean;
  excludeModelIds?: string[];
  preferredModelId?: string;
}

export interface ModelUtilityCandidate {
  modelId: string;
  modelName: string;
  isFree: boolean;
  tier: RoutingTier;
  qualityPrior: number;
  normalizedCost: number;
  latencyPenalty: number;
  utilityScore: number;
}

export interface RouterDecision {
  selectedModel: OpenRouterModel;
  complexityScore: number;
  escalated: boolean;
  taskType: RoutingTaskType;
  utilityScore: number;
  reason: string;
  complexityBreakdown: {
    lengthScore: number;
    codeMathDensity: number;
    turnDepthScore: number;
    modeBoost: number;
  };
  rankedCandidates: ModelUtilityCandidate[];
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
  createdAt: string;
}
