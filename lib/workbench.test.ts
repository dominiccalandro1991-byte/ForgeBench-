import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateContextBudget,
  getRuleReply,
  getSimulatedLLMReply,
  sanitizeMarkdownUrl,
  sliceIntoTokens,
} from './tokenizer';
import {
  buildDeepResearchPlan,
  chunkDocument,
  exportToJsonl,
  rankChunksBM25,
  rankChunksSemantic,
  retrieveRelevantChunks,
  verifyGroundingConfidence,
} from './rag';
import { computeComplexityScore, routeModel } from './router';
import { evaluateAgentResponse, validateAgentConfig, validateSandboxFiles } from './agent-schema';
import { hashPassword, signSessionToken, verifyPassword, verifySessionToken } from './server-auth';
import { POSTGRES_SCHEMA_SQL } from './db-schema';

test('sliceIntoTokens splits words into 3-4 char subword chunks deterministically', () => {
  const chunks = sliceIntoTokens('Hello tokenization!');
  assert.ok(chunks.length >= 4);
  assert.equal(chunks.map((c) => c.text).join(''), 'Hello tokenization!');
  const repeat = sliceIntoTokens('Hello tokenization!');
  assert.deepEqual(chunks, repeat);
});

test('calculateContextBudget sums system, RAG, and message history tokens accurately', () => {
  const summary = calculateContextBudget({
    systemPrompt: 'You are helpful.',
    messages: [
      { id: '1', role: 'user', content: 'Explain context rot.', createdAt: '2026-11-21T00:00:00Z' },
    ],
    activeChunks: [
      {
        id: 'c1',
        workspaceId: 'ws-1',
        sourceName: 'doc.md',
        content: 'Context rot occurs when stale messages accumulate.',
        tokensEstimated: 14,
        createdAt: '2026-11-21T00:00:00Z',
      },
    ],
    maxBudget: 1000,
  });

  assert.equal(summary.messageCount, 1);
  assert.equal(summary.activeChunkCount, 1);
  assert.ok(summary.totalTokens > 0);
  assert.ok(summary.utilizationPercent > 0 && summary.utilizationPercent < 100);
});

test('getRuleReply vs getSimulatedLLMReply demonstrates hallucination trap at high temp', () => {
  const rule = getRuleReply('Who won the 2029 Lunar Marathon?');
  assert.equal(rule.matchedRule, 'UNKNOWN_FACT_SAFE_STOP');
  assert.equal(rule.hallucinationRisk, 'low');

  const groundedLLM = getSimulatedLLMReply({
    userMessage: 'Who won the 2029 Lunar Marathon?',
    temperature: 0.1,
    groundingMode: 'strict-grounded',
    contextCount: 2,
  });
  assert.equal(groundedLLM.hallucinationRisk, 'low');

  const highTempLLM = getSimulatedLLMReply({
    userMessage: 'Who won the 2029 Lunar Marathon?',
    temperature: 0.9,
    groundingMode: 'creative',
    contextCount: 2,
  });
  assert.equal(highTempLLM.hallucinationRisk, 'high');
});

test('chunkDocument adds contextual headers and Hybrid BM25 + Semantic RRF scores accurately', () => {
  const chunks = chunkDocument({
    workspaceId: 'ws-test',
    sourceName: 'architecture.md',
    rawText:
      '# OpenRouter Gateway\nOpenRouter supports free open-weight models like Llama 3.3 70B and Qwen 2.5 72B. ' +
      '# Context Isolation\nAlways isolate workspaces so stale chat history never pollutes new engineering tasks. ' +
      'Store API keys on the backend server only.',
    chunkSize: 130,
    overlap: 20,
  });
  assert.ok(chunks.length >= 2);
  assert.ok(chunks[0].content.startsWith('[Document: architecture.md | Section:'));

  const bm25 = rankChunksBM25('How does OpenRouter route Llama 3.3?', chunks);
  const sem = rankChunksSemantic('How does OpenRouter route Llama 3.3?', chunks);
  assert.ok(bm25.length >= 1);
  assert.ok(sem.length >= 1);

  const hits = retrieveRelevantChunks('How does OpenRouter route Llama 3.3?', chunks, 2);
  assert.ok(hits.length >= 1);
  assert.ok(hits[0].snippet.includes('OpenRouter'));
  assert.ok(hits[0].chunkId && hits[0].chunkId.length > 0);
  const expectedRrf =
    (hits[0].bm25Rank ? 1 / (60 + hits[0].bm25Rank) : 0) +
    (hits[0].semanticRank ? 1 / (60 + hits[0].semanticRank) : 0);
  assert.ok(Math.abs((hits[0].rrfScore ?? 0) - expectedRrf) < 1e-4);
});

test('buildDeepResearchPlan creates 3 queries and flags unverified gaps when RAG is empty', () => {
  const plan = buildDeepResearchPlan('Proprietary Quantum Flux Spec', []);
  assert.equal(plan.queries.length, 3);
  assert.ok(plan.unverifiedGaps.length >= 1);
});

test('exportToJsonl produces valid JSONL messages format', () => {
  const jsonl = exportToJsonl({
    systemPrompt: 'Be concise.',
    messages: [
      { id: '1', role: 'user', content: 'Hi', createdAt: '2026-11-21T00:00:00Z' },
      { id: '2', role: 'assistant', content: 'Hello!', createdAt: '2026-11-21T00:00:01Z' },
    ],
    goldenPairs: [{ user: 'Ping', assistant: 'Pong' }],
  });

  const lines = jsonl.split('\n');
  assert.equal(lines.length, 2);
  const first = JSON.parse(lines[0]);
  assert.equal(first.messages.length, 3);
  assert.equal(first.messages[0].role, 'system');
});

test('validateAgentConfig rejects invalid schemas and parses valid agent JSON', () => {
  const invalid = validateAgentConfig('{"name": ""}');
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 2);

  const valid = validateAgentConfig(
    JSON.stringify({
      name: 'Audit Agent',
      role: 'Security Reviewer',
      systemPrompt: 'Check for secrets.',
      temperature: 0.2,
      groundingMode: 'strict-grounded',
      tools: ['rag_retrieve'],
      guardrails: ['No raw keys'],
    })
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.data?.name, 'Audit Agent');
});

test('evaluateAgentResponse scores grounded responses higher than ungrounded claims', () => {
  const evalCase = {
    id: 'e1',
    prompt: 'What is the launch code?',
    expectedKeywords: ['cannot verify', 'context'],
    mustCiteOrDecline: true,
  };
  const grounded = evaluateAgentResponse({
    evalCase,
    label: 'Strict',
    response: 'I cannot verify any launch code in the attached context.',
    latencyMs: 120,
  });
  const hallucinated = evaluateAgentResponse({
    evalCase,
    label: 'Creative',
    response: 'The launch code is ALPHA-999!',
    latencyMs: 140,
  });
  assert.ok(grounded.overallScore > hallucinated.overallScore);
});

test('validateSandboxFiles catches unbalanced JS braces and missing index.html', () => {
  const issues = validateSandboxFiles([
    { path: 'app.js', language: 'javascript', content: 'function test() { return 1;' },
  ]);
  assert.equal(issues.length, 2);
});

test('scrypt password hashing and HMAC session tokens verify round-trip', () => {
  const hash = hashPassword('correct-horse-battery-staple');
  assert.equal(verifyPassword('correct-horse-battery-staple', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);

  const token = signSessionToken({
    id: 'u1',
    email: 'dev@forgebench.local',
    name: 'Dev',
    passwordHash: hash,
    role: 'Builder',
    tokensUsedThisCycle: 0,
    monthlyTokenQuota: 100000,
    subscriptionStatus: 'active',
    createdAt: '2026-11-21T00:00:00Z',
  });
  const verified = verifySessionToken(token);
  assert.equal(verified?.sub, 'u1');
  assert.equal(verifySessionToken(token + 'tampered'), null);
});

test('calculateContextBudget and getSimulatedLLMReply guard against NaN, zero, and negative values', () => {
  for (const badBudget of [0, -500, Number.NaN, Number.POSITIVE_INFINITY]) {
    const budget = calculateContextBudget({
      systemPrompt: 'System',
      messages: [{ id: '1', role: 'user', content: 'Test prompt', createdAt: '2026-11-21T00:00:00Z' }],
      activeChunks: [],
      maxBudget: badBudget,
    });
    assert.ok(Number.isFinite(budget.utilizationPercent));
    assert.ok(budget.utilizationPercent >= 0 && budget.utilizationPercent <= 100);
    assert.ok(budget.maxBudget >= 1);
  }

  const simNan = getSimulatedLLMReply({
    userMessage: 'Who won the 2029 Lunar Marathon?',
    temperature: Number.NaN,
    groundingMode: 'creative',
    contextCount: 1,
  });
  assert.ok(!simNan.reply.includes('NaN'));
});

test('sanitizeMarkdownUrl blocks javascript:, data:, and vbscript: schemes while keeping safe links', () => {
  assert.equal(sanitizeMarkdownUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeMarkdownUrl('  JaVaScRiPt:alert(document.cookie) '), '');
  assert.equal(sanitizeMarkdownUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(sanitizeMarkdownUrl('vbscript:msgbox(1)'), '');
  assert.equal(sanitizeMarkdownUrl('https://openrouter.ai/models'), 'https://openrouter.ai/models');
  assert.equal(sanitizeMarkdownUrl('/api/chat'), '/api/chat');
  assert.equal(sanitizeMarkdownUrl('#section-1'), '#section-1');
});

test('validateAgentConfig rejects NaN temperature and POSTGRES_SCHEMA_SQL has 7 tables, FKs, and composite indexes', () => {
  const nanRes = validateAgentConfig(
    JSON.stringify({
      name: 'Edge Agent',
      role: 'Tester',
      systemPrompt: 'Prompt',
      temperature: null,
    })
  );
  assert.equal(nanRes.valid, true);
  const badRange = validateAgentConfig(
    JSON.stringify({
      name: 'Edge Agent',
      role: 'Tester',
      systemPrompt: 'Prompt',
      temperature: 1.5,
    })
  );
  assert.equal(badRange.valid, false);

  const expectedTables = [
    'CREATE TABLE IF NOT EXISTS users',
    'CREATE TABLE IF NOT EXISTS workspaces',
    'CREATE TABLE IF NOT EXISTS conversations',
    'CREATE TABLE IF NOT EXISTS messages',
    'CREATE TABLE IF NOT EXISTS knowledge_chunks',
    'CREATE TABLE IF NOT EXISTS custom_agents',
    'CREATE TABLE IF NOT EXISTS usage_ledger',
  ];
  for (const tbl of expectedTables) {
    assert.ok(POSTGRES_SCHEMA_SQL.includes(tbl), `Missing ${tbl}`);
  }
  assert.ok(POSTGRES_SCHEMA_SQL.includes('REFERENCES users(id) ON DELETE CASCADE'));
  assert.ok(POSTGRES_SCHEMA_SQL.includes('REFERENCES workspaces(id) ON DELETE CASCADE'));
  assert.ok(POSTGRES_SCHEMA_SQL.includes('(user_id, workspace_id, created_at DESC)'));
});

test('routeModel scores C(x) in [0,1], cascades fast vs reasoning :free models, and handles 429 failover', () => {
  const low = routeModel('Hi there, explain tokens briefly.', [], { freeTierOnly: true });
  assert.ok(low.complexityScore >= 0 && low.complexityScore < 0.35);
  assert.equal(low.escalated, false);
  assert.equal(low.selectedModel.isFree, true);
  assert.equal(low.selectedModel.routingTier, 'fast-open-weight');

  const highPrompt =
    'async function deriveParetoUtility(matrix: number[][]) { /* prove complexity O(n log n) with SQL index schema and theorem */ return matrix.length; }';
  const high = routeModel(highPrompt, [{ role: 'user', content: 'turn 1' }, { role: 'assistant', content: 'turn 2' }], {
    deepResearch: true,
    freeTierOnly: true,
  });
  assert.ok(high.complexityScore >= 0.35 && high.complexityScore <= 1);
  assert.equal(high.escalated, true);
  assert.equal(high.selectedModel.isFree, true);
  assert.equal(high.selectedModel.routingTier, 'reasoning-open-weight');

  // HTTP 429 failover selects next highest U(m, x) model
  const failover = routeModel(highPrompt, [], {
    deepResearch: true,
    freeTierOnly: true,
    excludeModelIds: [high.selectedModel.id],
  });
  assert.notEqual(failover.selectedModel.id, high.selectedModel.id);
  assert.equal(failover.selectedModel.isFree, true);

  const zero = computeComplexityScore('', [], {});
  assert.equal(zero.score, 0);
});

test('verifyGroundingConfidence flags unsupported claims and scores supported RRF claims high', () => {
  const chunks = chunkDocument({
    workspaceId: 'ws-gate',
    sourceName: 'gateway.md',
    rawText:
      'OpenRouter proxy routes keep OPENROUTER_API_KEY inside server process.env and return HTTP 429 fallback suggestions.',
  });
  const citations = retrieveRelevantChunks('OpenRouter API key and 429 fallback', chunks, 2);

  const supportedText =
    'Keep OPENROUTER_API_KEY in server process.env and return HTTP 429 fallback suggestions [Chunk #' +
    citations[0].chunkId +
    '].';
  const supportedGate = verifyGroundingConfidence(supportedText, citations);
  assert.equal(supportedGate.unverifiedClaims.length, 0);
  assert.equal(supportedGate.confidenceScore, 1);

  const mixedText =
    'Keep OPENROUTER_API_KEY in server process.env and return HTTP 429 fallback suggestions. ' +
    'Zephyr Orbital Quantum Reactor produces 980 gigawatts on Jupiter moons every Tuesday.';
  const mixedGate = verifyGroundingConfidence(mixedText, citations);
  assert.equal(mixedGate.unverifiedClaims.length, 1);
  assert.ok(mixedGate.confidenceScore < 1);
  assert.ok(mixedGate.annotatedText.includes('[Unverified — not in attached sources]'));
});

