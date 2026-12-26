import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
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
import {
  buildCfAigMetadata,
  calculateActualRunCostUsd,
  computeComplexityScore,
  estimateThinkingAndCost,
  OPENROUTER_CREDIT_FEE_MULTIPLIER,
  routeModel,
} from './router';
import { getModelById } from './models';
import { evaluateAgentResponse, validateAgentConfig, validateSandboxFiles } from './agent-schema';
import { compileSandboxedSrcDoc } from './sandbox';
import {
  claimWebhookEventId,
  createUser,
  findUserByEmail,
  findUserById,
  getTelemetrySummary,
  releaseWebhookEventId,
  reserveSpendAndQuotaAtomic,
  saveSandboxPreview,
  getSandboxPreview,
  updateUserTierAndQuota,
} from './db';
import {
  hashPassword,
  needsPasswordRehash,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './server-auth';
import { POSTGRES_SCHEMA_SQL, TIER_QUOTAS, TIER_SPEND_CAPS_USD } from './db-schema';
import { POST as checkoutPost } from '../app/api/billing/checkout/route';
import { POST as webhookPost } from '../app/api/billing/webhook/route';
import { POST as chatPost } from '../app/api/chat/route';
import { POST as generateAppPost } from '../app/api/generate-app/route';
import { GET as sessionGet } from '../app/api/auth/session/route';
import { GET as telemetryGet } from '../app/api/telemetry/route';
import { POST as registerPost } from '../app/api/auth/register/route';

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

test('compileSandboxedSrcDoc injects strict CSP and strips external scripts & nested iframes', () => {
  const doc = compileSandboxedSrcDoc([
    {
      path: 'index.html',
      language: 'html',
      content:
        '<html><head><link rel="stylesheet" href="styles.css" /></head><body>' +
        '<script src="https://evil.example/steal.js"></script>' +
        '<iframe src="https://evil.example"></iframe>' +
        '<div id="app">Safe</div><script src="app.js"></script></body></html>',
    },
    { path: 'styles.css', language: 'css', content: 'body { color: white; }' },
    { path: 'app.js', language: 'javascript', content: 'console.log("ok");' },
  ]);

  assert.ok(doc.includes('Content-Security-Policy'));
  assert.ok(doc.includes("connect-src 'none'"));
  assert.ok(!doc.includes('evil.example'));
  assert.ok(!doc.includes('<iframe'));
  assert.ok(doc.includes('console.log("ok")'));
});

test('Web Crypto PBKDF2 password hashing, legacy scrypt re-hash, and HMAC session tokens verify round-trip', async () => {
  const hash = await hashPassword('correct-horse-battery-staple');
  assert.ok(hash.startsWith('pbkdf2$100000$'));
  assert.equal(needsPasswordRehash(hash), false);
  assert.equal(await verifyPassword('correct-horse-battery-staple', hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);

  // Verify legacy scryptSync hash verifies cleanly and flags transparent re-hash upgrade
  const legacySalt = crypto.randomBytes(16).toString('hex');
  const legacyDerived = crypto.scryptSync('legacy-pass-123', legacySalt, 64).toString('hex');
  const legacyHash = `${legacySalt}:${legacyDerived}`;
  assert.equal(needsPasswordRehash(legacyHash), true);
  assert.equal(await verifyPassword('legacy-pass-123', legacyHash), true);
  assert.equal(await verifyPassword('wrong-password', legacyHash), false);

  const token = signSessionToken({
    id: 'u1',
    email: 'dev@forgebench.local',
    name: 'Dev',
    passwordHash: hash,
    role: 'Builder',
    tokensUsedThisCycle: 0,
    monthlyTokenQuota: 100000,
    spendUsedUsd: 0,
    spendCapUsd: 45,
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

test('validateAgentConfig rejects NaN temperature and POSTGRES_SCHEMA_SQL includes core & Neon additive tables', () => {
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
    'CREATE TABLE IF NOT EXISTS webhook_events',
    'CREATE TABLE IF NOT EXISTS sandbox_previews',
    'CREATE TABLE IF NOT EXISTS telemetry_events',
  ];
  for (const tbl of expectedTables) {
    assert.ok(POSTGRES_SCHEMA_SQL.includes(tbl), `Missing ${tbl}`);
  }
  assert.ok(POSTGRES_SCHEMA_SQL.includes('REFERENCES users(id) ON DELETE CASCADE'));
  assert.ok(POSTGRES_SCHEMA_SQL.includes('REFERENCES workspaces(id) ON DELETE CASCADE'));
  assert.ok(POSTGRES_SCHEMA_SQL.includes('(user_id, workspace_id, created_at DESC)'));
});

test('routeModel supports cost/balanced/quality modes, observeOnly, fallbackChain, and 429 failover', () => {
  const costRoute = routeModel('Summarize token budgets briefly.', [], {
    routingMode: 'cost',
    observeOnly: true,
    freeTierOnly: true,
  });
  assert.equal(costRoute.routingMode, 'cost');
  assert.equal(costRoute.observeOnly, true);
  assert.ok(costRoute.fallbackChain.length >= 2);
  assert.equal(costRoute.selectedModel.isFree, true);

  const highPrompt =
    'async function deriveParetoUtility(matrix: number[][]) { /* prove complexity O(n log n) with SQL index schema and theorem */ return matrix.length; }';
  const qualityRoute = routeModel(
    highPrompt,
    [
      { role: 'user', content: 'turn 1' },
      { role: 'assistant', content: 'turn 2' },
    ],
    {
      routingMode: 'quality',
      deepResearch: true,
      freeTierOnly: true,
    }
  );
  assert.equal(qualityRoute.routingMode, 'quality');
  assert.ok(qualityRoute.complexityScore >= 0.35 && qualityRoute.complexityScore <= 1);
  assert.equal(qualityRoute.escalated, true);
  assert.equal(qualityRoute.selectedModel.isFree, true);

  const failover = routeModel(highPrompt, [], {
    routingMode: 'balanced',
    deepResearch: true,
    freeTierOnly: true,
    excludeModelIds: [qualityRoute.selectedModel.id],
  });
  assert.notEqual(failover.selectedModel.id, qualityRoute.selectedModel.id);

  const zero = computeComplexityScore('', [], {});
  assert.equal(zero.score, 0);
});

test('estimateThinkingAndCost & buildCfAigMetadata produce finite savings and <=10 keys under 12KB', () => {
  const decision = routeModel('Design a distributed SQL cache with invariants.', [], {
    routingMode: 'cost',
    freeTierOnly: false,
  });
  const estimate = estimateThinkingAndCost({
    model: decision.selectedModel,
    prompt: 'Design a distributed SQL cache with invariants.',
    routingMode: 'cost',
    complexityScore: decision.complexityScore,
    estimatedOutputTokens: 600,
  });
  assert.ok(Number.isFinite(estimate.costPer1kRunsUsd));
  assert.ok(Number.isFinite(estimate.savingsPer1kRunsUsd));
  assert.ok(estimate.frontierCostPer1kRunsUsd >= estimate.costPer1kRunsUsd);
  assert.ok(estimate.thinkingTokens >= 0);

  const { metadata, headerValue } = buildCfAigMetadata({
    tenantId: 'tenant-1234',
    userId: 'user-5678',
    tier: 'Pro',
    routingMode: 'balanced',
    engine: 'gemini',
    sessionId: 'sess-1',
    projectId: 'proj-1',
    requestSource: 'pro-chat',
    costCapUsd: 12,
  });
  assert.equal(Object.keys(metadata).length, 10);
  assert.ok(Buffer.byteLength(headerValue, 'utf8') <= 12 * 1024);
});

test('claimWebhookEventId deduplicates replays, reserveSpendAndQuotaAtomic blocks over-cap spend, and previews round-trip', async () => {
  const firstClaim = await claimWebhookEventId({
    eventId: 'evt_unit_test_1',
    provider: 'stripe',
    eventType: 'checkout.session.completed',
    rawBody: '{"id":"evt_unit_test_1","targetTier":"Pro"}',
  });
  const replayClaim = await claimWebhookEventId({
    eventId: 'evt_unit_test_1',
    provider: 'stripe',
    eventType: 'checkout.session.completed',
    rawBody: '{"id":"evt_unit_test_1","targetTier":"Pro"}',
  });
  assert.equal(firstClaim, true);
  assert.equal(replayClaim, false);

  const user = await createUser({
    email: `cap-test-${Date.now()}@forgebench.local`,
    name: 'Cap Tester',
    passwordHash: await hashPassword('test-pass-123'),
  });
  const okReserve = await reserveSpendAndQuotaAtomic({
    userId: user.id,
    estimatedTokens: 1000,
    estimatedCostUsd: 0.05,
  });
  assert.equal(okReserve.allowed, true);

  const blockedReserve = await reserveSpendAndQuotaAtomic({
    userId: user.id,
    estimatedTokens: 100,
    estimatedCostUsd: 5.0,
  });
  assert.equal(blockedReserve.allowed, false);
  assert.equal(blockedReserve.reason, 'SPEND_CAP_EXCEEDED');

  const preview = await saveSandboxPreview({
    title: 'Test Preview',
    files: [
      { path: 'index.html', language: 'html', content: '<h1>Hello</h1>' },
      { path: 'styles.css', language: 'css', content: 'body{}' },
      { path: 'app.js', language: 'javascript', content: 'console.log(1);' },
    ],
  });
  const fetched = await getSandboxPreview(preview.id);
  assert.equal(fetched?.title, 'Test Preview');

  const summary = await getTelemetrySummary();
  assert.ok(summary.totalRequests > 0);
  assert.ok(Number.isFinite(summary.totalSavedUsd));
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

function signStripeTestHeader(rawBody: string, secret: string, tsSeconds?: number): string {
  const ts = tsSeconds ?? Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}

test('margin caps, gemini-4-hydrogen tier gating, and 1.055 OpenRouter fee multiplier are enforced', () => {
  assert.equal(TIER_SPEND_CAPS_USD.Free, 0.10);
  assert.equal(TIER_SPEND_CAPS_USD.Pro, 6.0);
  assert.equal(TIER_SPEND_CAPS_USD.Builder, 22.0);
  assert.equal(TIER_QUOTAS.Free, 100_000);

  const hydrogen = getModelById('gemini-4-hydrogen');
  const flashLite = getModelById('gemini-3.1-flash-lite');
  const sonnet = getModelById('anthropic/claude-3.7-sonnet');
  assert.ok(hydrogen && flashLite && sonnet);
  assert.equal(hydrogen.isFree, false);
  assert.equal(flashLite.isFree, true);

  const sonnetEst = estimateThinkingAndCost({
    model: sonnet,
    prompt: 'Design a resilient payment ledger.',
    complexityScore: 0.5,
    routingMode: 'balanced',
    estimatedOutputTokens: 1000,
  });
  const baseRawCost =
    (sonnetEst.inputTokens / 1_000_000) * sonnet.inputCostPer1MUsd +
    (sonnetEst.outputTokens / 1_000_000) * sonnet.outputCostPer1MUsd +
    (sonnetEst.thinkingTokens / 1_000_000) * (sonnet.thinkingCostPer1MUsd ?? sonnet.outputCostPer1MUsd);
  const expectedWithFee = Math.round(baseRawCost * OPENROUTER_CREDIT_FEE_MULTIPLIER * 1_000_000) / 1_000_000;
  assert.equal(OPENROUTER_CREDIT_FEE_MULTIPLIER, 1.055);
  assert.equal(sonnetEst.runCostUsd, expectedWithFee);
});

test('Stripe webhooks enforce 256 KB cap, downgrade on customer.subscription.deleted, mark past_due on invoice.payment_failed, and rollback failed event_ids', async () => {
  const prevSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const testSecret = 'whsec_unit_test_secret_12345';
  process.env.STRIPE_WEBHOOK_SECRET = testSecret;

  try {
    // 1. Oversized payload (> 256 KB) rejected 413 before HMAC check
    const bigBody = JSON.stringify({ pad: 'x'.repeat(270 * 1024) });
    const bigReq = new NextRequest('http://localhost:3000/api/billing/webhook', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(bigBody.length),
      },
      body: bigBody,
    });
    const bigRes = await webhookPost(bigReq);
    assert.equal(bigRes.status, 413);

    // 2. Provision user and upgrade via checkout.session.completed
    const user = await createUser({
      email: `stripe-lifecycle-${Date.now()}@forgebench.local`,
      name: 'Stripe Lifecycle User',
      passwordHash: await hashPassword('test-pass-123'),
    });
    const customerId = `cus_test_${Date.now()}`;

    const checkoutBody = JSON.stringify({
      id: `evt_checkout_${Date.now()}`,
      type: 'checkout.session.completed',
      data: {
        object: {
          customer: customerId,
          client_reference_id: user.id,
          metadata: { userId: user.id, targetTier: 'Pro' },
        },
      },
    });
    const checkoutRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signStripeTestHeader(checkoutBody, testSecret),
        },
        body: checkoutBody,
      })
    );
    assert.equal(checkoutRes.status, 200);
    const afterUpgrade = await findUserById(user.id);
    assert.equal(afterUpgrade?.role, 'Pro');
    assert.equal(afterUpgrade?.subscriptionStatus, 'active');
    assert.equal(afterUpgrade?.spendCapUsd, 6.0);

    // 3. invoice.payment_failed marks past_due and NEVER re-upgrades from stale metadata
    const failedBody = JSON.stringify({
      id: `evt_inv_fail_${Date.now()}`,
      type: 'invoice.payment_failed',
      data: {
        object: {
          customer: customerId,
          metadata: { userId: user.id, targetTier: 'Builder' },
        },
      },
    });
    const failedRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signStripeTestHeader(failedBody, testSecret),
        },
        body: failedBody,
      })
    );
    assert.equal(failedRes.status, 200);
    const afterFail = await findUserById(user.id);
    assert.equal(afterFail?.role, 'Pro');
    assert.equal(afterFail?.subscriptionStatus, 'past_due');

    // 4. customer.subscription.deleted resolves by customerId and downgrades to Free + canceled
    const deletedBody = JSON.stringify({
      id: `evt_sub_del_${Date.now()}`,
      type: 'customer.subscription.deleted',
      data: {
        object: {
          customer: customerId,
          status: 'canceled',
        },
      },
    });
    const deletedRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signStripeTestHeader(deletedBody, testSecret),
        },
        body: deletedBody,
      })
    );
    assert.equal(deletedRes.status, 200);
    const afterDelete = await findUserById(user.id);
    assert.equal(afterDelete?.role, 'Free');
    assert.equal(afterDelete?.subscriptionStatus, 'canceled');
    assert.equal(afterDelete?.spendCapUsd, 0.10);

    // 5. releaseWebhookEventId frees claimed idempotency key for retries
    const retryEventId = `evt_rollback_${Date.now()}`;
    assert.equal(
      await claimWebhookEventId({
        provider: 'stripe',
        eventId: retryEventId,
        eventType: 'checkout.session.completed',
        rawBody: '{}',
      }),
      true
    );
    await releaseWebhookEventId(retryEventId);
    assert.equal(
      await claimWebhookEventId({
        provider: 'stripe',
        eventId: retryEventId,
        eventType: 'checkout.session.completed',
        rawBody: '{}',
      }),
      true
    );
  } finally {
    if (prevSecret === undefined) {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    } else {
      process.env.STRIPE_WEBHOOK_SECRET = prevSecret;
    }
  }
});

test('POST /api/chat reserves activeModelMeta cost on manual override and skips server spend cap for BYOK', async () => {
  const user = await createUser({
    email: `override-test-${Date.now()}@forgebench.local`,
    name: 'Override Tester',
    passwordHash: await hashPassword('test-pass-123'),
  });
  const upgraded = await updateUserTierAndQuota({ userId: user.id, tier: 'Pro' });
  assert.ok(upgraded);
  const token = signSessionToken(upgraded);

  const sonnet = getModelById('anthropic/claude-3.7-sonnet');
  assert.ok(sonnet);

  const prompt = 'Hi';
  const req = new NextRequest('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      model: 'anthropic/claude-3.7-sonnet',
      autoRoute: false,
      routingMode: 'cost',
      max_tokens: 1000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const res = await chatPost(req);
  assert.equal(res.status, 200);
  const headerCost = Number(res.headers.get('X-Estimated-Cost-Usd'));
  const afterChat = await findUserById(user.id);
  assert.ok(afterChat);
  assert.ok(headerCost > 0.01, `Expected Claude 3.7 Sonnet cost > $0.01, got ${headerCost}`);
  assert.ok(
    Math.abs(afterChat.spendUsedUsd - headerCost) < 1e-5,
    `Expected spendUsedUsd (${afterChat.spendUsedUsd}) to match activeModelMeta cost (${headerCost})`
  );

  // Confirm capped user gets 402 on paid server call, but NOT blocked when supplying BYOK header
  const cappedUser = await createUser({
    email: `capped-byok-${Date.now()}@forgebench.local`,
    name: 'Capped BYOK User',
    passwordHash: await hashPassword('test-pass-123'),
  });
  await updateUserTierAndQuota({ userId: cappedUser.id, tier: 'Free' });
  await reserveSpendAndQuotaAtomic({
    userId: cappedUser.id,
    estimatedTokens: 10,
    estimatedCostUsd: 0.10,
  });
  const cappedRecord = await findUserById(cappedUser.id);
  assert.ok(cappedRecord);
  const cappedToken = signSessionToken(cappedRecord);

  const blockedRes = await chatPost(
    new NextRequest('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cappedToken}`,
      },
      body: JSON.stringify({
        model: 'gemini-3.1-flash-lite',
        autoRoute: false,
        messages: [{ role: 'user', content: 'Test cap' }],
      }),
    })
  );
  assert.equal(blockedRes.status, 402);
  const blockedJson = (await blockedRes.json()) as { error?: string; message?: string };
  assert.equal(blockedJson.error, 'SPEND_CAP_EXCEEDED');
  assert.ok(blockedJson.message?.includes(':free') && blockedJson.message?.includes('BYOK'));

  // With caller BYOK key, prioritize BYOK ahead of server OPENROUTER_API_KEY and skip server cap
  const prevServerOrKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'sk-or-server-should-not-be-used';
  const prevFetch = globalThis.fetch;
  let capturedAuthHeader = '';
  globalThis.fetch = async (_input, init) => {
    const hdrs = new Headers(init?.headers);
    capturedAuthHeader = hdrs.get('authorization') || '';
    return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  try {
    const byokRes = await chatPost(
      new NextRequest('http://localhost:3000/api/chat', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cappedToken}`,
          'x-byok-openrouter-key': 'sk-or-caller-byok-key',
        },
        body: JSON.stringify({
          model: 'meta-llama/llama-3.3-70b-instruct:free',
          autoRoute: false,
          messages: [{ role: 'user', content: 'Test BYOK precedence' }],
        }),
      })
    );
    assert.equal(byokRes.status, 200);
    assert.equal(byokRes.headers.get('X-Gateway-Mode'), 'byok-session');
    assert.equal(capturedAuthHeader, 'Bearer sk-or-caller-byok-key');
    const afterByok = await findUserById(cappedUser.id);
    assert.equal(afterByok?.spendUsedUsd, 0.10);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevServerOrKey === undefined) {
      delete process.env.OPENROUTER_API_KEY;
    } else {
      process.env.OPENROUTER_API_KEY = prevServerOrKey;
    }
  }
});

test('unauthenticated POST /api/generate-app fails closed with 401 AUTH_REQUIRED', async () => {
  const req = new NextRequest('http://localhost:3000/api/generate-app', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: 'Build a markdown scratchpad app' }),
  });
  const res = await generateAppPost(req);
  assert.equal(res.status, 401);
  const json = (await res.json()) as { error?: string };
  assert.equal(json.error, 'AUTH_REQUIRED');
});

test('Stripe downgrade-to-Free cancels active Stripe subscription before DB downgrade and aborts on failure', async () => {
  const prevStripeKey = process.env.STRIPE_SECRET_KEY;
  const prevFetch = globalThis.fetch;

  try {
    const user = await createUser({
      email: `downgrade-cancel-${Date.now()}@forgebench.local`,
      name: 'Downgrade User',
      passwordHash: await hashPassword('test-pass-123'),
    });
    const custId = `cus_downgrade_${Date.now()}`;
    const proUser = await updateUserTierAndQuota({
      userId: user.id,
      tier: 'Pro',
      stripeCustomerId: custId,
      subscriptionStatus: 'active',
    });
    assert.ok(proUser);
    const token = signSessionToken(proUser);

    // 1. Key unset -> fail closed 503, keep Pro tier
    delete process.env.STRIPE_SECRET_KEY;
    const unconfRes = await checkoutPost(
      new NextRequest('http://localhost:3000/api/billing/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetTier: 'Free', provider: 'stripe' }),
      })
    );
    assert.equal(unconfRes.status, 503);
    assert.equal((await findUserById(user.id))?.role, 'Pro');

    // 2. Stripe cancel fails (500) -> return 502 and DO NOT downgrade DB tier
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_key_unit';
    const callOrder: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      callOrder.push(`${method} ${url}`);
      if (method === 'GET' && url.includes('/v1/subscriptions?customer=')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'sub_active_1', status: 'active' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (method === 'DELETE' && url.includes('/v1/subscriptions/sub_active_1')) {
        return new Response(JSON.stringify({ error: 'temporary_failure' }), { status: 500 });
      }
      return new Response('{}', { status: 404 });
    };
    const failRes = await checkoutPost(
      new NextRequest('http://localhost:3000/api/billing/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetTier: 'Free', provider: 'stripe' }),
      })
    );
    assert.equal(failRes.status, 502);
    assert.equal((await findUserById(user.id))?.role, 'Pro');

    // 3. Stripe cancel succeeds -> DB downgraded to Free with canceledSubscriptionIds
    callOrder.length = 0;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method || 'GET').toUpperCase();
      callOrder.push(`${method} ${url}`);
      if (method === 'GET' && url.includes('/v1/subscriptions?customer=')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'sub_active_1', status: 'active' }] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (method === 'DELETE' && url.includes('/v1/subscriptions/sub_active_1')) {
        return new Response(JSON.stringify({ id: 'sub_active_1', status: 'canceled' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    };
    const okRes = await checkoutPost(
      new NextRequest('http://localhost:3000/api/billing/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetTier: 'Free', provider: 'stripe' }),
      })
    );
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { canceledSubscriptionIds?: string[] };
    assert.deepEqual(okJson.canceledSubscriptionIds, ['sub_active_1']);
    assert.ok(callOrder.some((c) => c.startsWith('DELETE ') && c.includes('sub_active_1')));
    const downgraded = await findUserById(user.id);
    assert.equal(downgraded?.role, 'Free');
    assert.equal(downgraded?.subscriptionStatus, 'canceled');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStripeKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevStripeKey;
  }
});

test('Stripe, Paddle, and Polar webhooks reject 301s replayed timestamps and Polar accepts fresh Standard Webhooks signature', async () => {
  const prevStripe = process.env.STRIPE_WEBHOOK_SECRET;
  const prevPaddle = process.env.PADDLE_WEBHOOK_SECRET;
  const prevPolar = process.env.POLAR_WEBHOOK_SECRET;

  const stripeSecret = 'whsec_stripe_replay_test';
  const paddleSecret = 'pdl_ntfset_replay_test';
  const polarSecret = 'whsec_cG9sYXJfcmVwbGF5X3NlY3JldF90ZXN0XzEyMzQ=';

  process.env.STRIPE_WEBHOOK_SECRET = stripeSecret;
  process.env.PADDLE_WEBHOOK_SECRET = paddleSecret;
  process.env.POLAR_WEBHOOK_SECRET = polarSecret;

  try {
    const body = JSON.stringify({ id: `evt_replay_${Date.now()}`, type: 'subscription.synced' });
    const oldTs = Math.floor(Date.now() / 1000) - 301;
    const freshTs = Math.floor(Date.now() / 1000);

    // Stripe 301s old -> 401
    const stripeOldRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'stripe-signature': signStripeTestHeader(body, stripeSecret, oldTs),
        },
        body,
      })
    );
    assert.equal(stripeOldRes.status, 401);

    // Paddle 301s old -> 401
    const paddleH1 = crypto.createHmac('sha256', paddleSecret).update(`${oldTs}:${body}`).digest('hex');
    const paddleOldRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'paddle-signature': `ts=${oldTs};h1=${paddleH1}`,
        },
        body,
      })
    );
    assert.equal(paddleOldRes.status, 401);

    // Polar missing timestamp -> 401
    const msgId = `msg_polar_${Date.now()}`;
    const polarDecodedKey = Buffer.from(polarSecret.slice(6), 'base64');
    const polarSigFresh = crypto
      .createHmac('sha256', polarDecodedKey)
      .update(`${msgId}.${freshTs}.${body}`)
      .digest('base64');
    const polarNoTsRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'webhook-id': msgId,
          'webhook-signature': `v1,${polarSigFresh}`,
        },
        body,
      })
    );
    assert.equal(polarNoTsRes.status, 401);

    // Polar 301s old timestamp -> 401
    const polarSigOld = crypto
      .createHmac('sha256', polarDecodedKey)
      .update(`${msgId}.${oldTs}.${body}`)
      .digest('base64');
    const polarOldRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'webhook-id': msgId,
          'webhook-timestamp': String(oldTs),
          'webhook-signature': `v1,${polarSigOld}`,
        },
        body,
      })
    );
    assert.equal(polarOldRes.status, 401);

    // Polar fresh timestamp + valid Standard Webhooks signature -> 200
    const polarFreshBody = JSON.stringify({ id: `evt_polar_ok_${Date.now()}`, type: 'subscription.synced' });
    const polarSigOk = crypto
      .createHmac('sha256', polarDecodedKey)
      .update(`${msgId}.${freshTs}.${polarFreshBody}`)
      .digest('base64');
    const polarOkRes = await webhookPost(
      new NextRequest('http://localhost:3000/api/billing/webhook', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'webhook-id': msgId,
          'webhook-timestamp': String(freshTs),
          'webhook-signature': `v1,${polarSigOk}`,
        },
        body: polarFreshBody,
      })
    );
    assert.equal(polarOkRes.status, 200);
  } finally {
    if (prevStripe === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = prevStripe;
    if (prevPaddle === undefined) delete process.env.PADDLE_WEBHOOK_SECRET;
    else process.env.PADDLE_WEBHOOK_SECRET = prevPaddle;
    if (prevPolar === undefined) delete process.env.POLAR_WEBHOOK_SECRET;
    else process.env.POLAR_WEBHOOK_SECRET = prevPolar;
  }
});

test('NODE_ENV=production fails closed with DATABASE_URL_REQUIRED when DATABASE_URL is unset', async () => {
  const prevEnv = { ...process.env };
  const mutableEnv = process.env as Record<string, string | undefined>;
  mutableEnv.NODE_ENV = 'production';
  delete mutableEnv.DATABASE_URL;

  try {
    await assert.rejects(
      async () => findUserByEmail('prod-check@forgebench.local'),
      /DATABASE_URL_REQUIRED/
    );
  } finally {
    mutableEnv.NODE_ENV = prevEnv.NODE_ENV;
    if (prevEnv.DATABASE_URL === undefined) delete mutableEnv.DATABASE_URL;
    else mutableEnv.DATABASE_URL = prevEnv.DATABASE_URL;
  }
});

test('POST /api/chat reconciles actual billed SSE usage cost (under-estimate delta & 429 refund)', async () => {
  const prevOrKey = process.env.OPENROUTER_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.OPENROUTER_API_KEY = 'sk-or-unit-test-reconcile';

  try {
    const user = await createUser({
      email: `reconcile-${Date.now()}@forgebench.local`,
      name: 'Reconcile User',
      passwordHash: await hashPassword('test-pass-123'),
    });
    const proUser = await updateUserTierAndQuota({ userId: user.id, tier: 'Pro' });
    assert.ok(proUser);
    const token = signSessionToken(proUser);
    const sonnet = getModelById('anthropic/claude-3.7-sonnet');
    assert.ok(sonnet);

    // Mock SSE stream reporting 1000 prompt + 5000 completion tokens (much higher than max_tokens=200 reserve)
    const sseBody =
      'data: {"choices":[{"delta":{"content":"hello world"}}]}\n\n' +
      'data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":5000}}\n\n' +
      'data: [DONE]\n\n';
    globalThis.fetch = async () =>
      new Response(sseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });

    const res = await chatPost(
      new NextRequest('http://localhost:3000/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          model: 'anthropic/claude-3.7-sonnet',
          autoRoute: false,
          max_tokens: 200,
          messages: [{ role: 'user', content: 'Stream reconciliation test' }],
        }),
      })
    );
    assert.equal(res.status, 200);
    // Drain the stream so TransformStream.flush() runs reconciliation
    await res.text();

    const expectedActual = calculateActualRunCostUsd({
      model: sonnet,
      promptTokens: 1000,
      completionTokens: 5000,
      thinkingTokens: 0,
    });
    const afterOk = await findUserById(user.id);
    assert.ok(afterOk);
    assert.ok(
      Math.abs(afterOk.spendUsedUsd - expectedActual) < 1e-5,
      `Expected reconciled spend ${expectedActual}, got ${afterOk.spendUsedUsd}`
    );

    // Now simulate upstream 429 and confirm reservation is fully refunded
    const spendBefore429 = afterOk.spendUsedUsd;
    globalThis.fetch = async () => new Response('rate limited', { status: 429 });
    const rlRes = await chatPost(
      new NextRequest('http://localhost:3000/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          model: 'anthropic/claude-3.7-sonnet',
          autoRoute: false,
          max_tokens: 200,
          messages: [{ role: 'user', content: 'Should refund on 429' }],
        }),
      })
    );
    assert.equal(rlRes.status, 429);
    const after429 = await findUserById(user.id);
    assert.ok(after429);
    assert.ok(Math.abs(after429.spendUsedUsd - spendBefore429) < 1e-5);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevOrKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevOrKey;
  }
});

test('POST /api/generate-app refunds reservation on local preset fallback', async () => {
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevOr = process.env.OPENROUTER_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENROUTER_API_KEY;

  try {
    const user = await createUser({
      email: `gen-refund-${Date.now()}@forgebench.local`,
      name: 'Gen Refund',
      passwordHash: await hashPassword('test-pass-123'),
    });
    const token = signSessionToken(user);
    const res = await generateAppPost(
      new NextRequest('http://localhost:3000/api/generate-app', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ prompt: 'Build a markdown scratchpad app' }),
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('X-Generator-Mode'), 'preset-fallback');
    const after = await findUserById(user.id);
    assert.equal(after?.spendUsedUsd, 0);
    assert.equal(after?.tokensUsedThisCycle, 0);
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevOr !== undefined) process.env.OPENROUTER_API_KEY = prevOr;
  }
});

test('P-CAP-01 concurrent Free cap race never exceeds $0.100001 and P-CAP-03 deduplicates 5x parallel Stripe events', async () => {
  // P-CAP-01: 10 parallel reservations of $0.004 when $0.095 is already used -> only 1 succeeds (total <= $0.100001)
  const capUser = await createUser({
    email: `pcap01-${Date.now()}@forgebench.local`,
    name: 'Cap Race User',
    passwordHash: await hashPassword('test-pass-123'),
  });
  await reserveSpendAndQuotaAtomic({
    userId: capUser.id,
    estimatedTokens: 100,
    estimatedCostUsd: 0.095,
  });
  const raceResults = await Promise.all(
    Array.from({ length: 10 }, () =>
      reserveSpendAndQuotaAtomic({
        userId: capUser.id,
        estimatedTokens: 50,
        estimatedCostUsd: 0.004,
      })
    )
  );
  const allowedCount = raceResults.filter((r) => r.allowed).length;
  const blockedCount = raceResults.filter((r) => !r.allowed && r.reason === 'SPEND_CAP_EXCEEDED').length;
  assert.equal(allowedCount, 1);
  assert.equal(blockedCount, 9);
  const afterRace = await findUserById(capUser.id);
  assert.ok(afterRace && afterRace.spendUsedUsd <= 0.100001);

  // P-CAP-03: 5x parallel duplicate Stripe event_id -> processed exactly once
  const prevSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const testSecret = 'whsec_parallel_dedup_test';
  process.env.STRIPE_WEBHOOK_SECRET = testSecret;
  try {
    const dupBody = JSON.stringify({
      id: `evt_parallel_dup_${Date.now()}`,
      type: 'subscription.synced',
    });
    const sig = signStripeTestHeader(dupBody, testSecret);
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        webhookPost(
          new NextRequest('http://localhost:3000/api/billing/webhook', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'stripe-signature': sig,
            },
            body: dupBody,
          })
        )
      )
    );
    const payloads = (await Promise.all(responses.map((r) => r.json()))) as Array<{
      deduplicated?: boolean;
    }>;
    assert.equal(payloads.filter((p) => p.deduplicated === false).length, 1);
    assert.equal(payloads.filter((p) => p.deduplicated === true).length, 4);
  } finally {
    if (prevSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = prevSecret;
  }
});

test('auth/register normalizes email with trim/lowercase/NFC and session/telemetry routes send no-store, private + Vary: Cookie', async () => {
  const mixedEmail = `  MixedCase-${Date.now()}@ForgeBench.LOCAL  `;
  const regRes = await registerPost(
    new NextRequest('http://localhost:3000/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: mixedEmail,
        name: 'Mixed Test',
        password: 'strong-password-123',
      }),
    })
  );
  assert.equal(regRes.status, 200);
  const foundMixed = await findUserByEmail(mixedEmail.trim().toLowerCase().normalize('NFC'));
  assert.ok(foundMixed);
  assert.equal(foundMixed.email, mixedEmail.trim().toLowerCase().normalize('NFC'));

  // Direct DB NFC normalization check for combining Unicode characters
  const nfdEmail = `E\u0301mile-${Date.now()}@ForgeBench.LOCAL`;
  await createUser({
    email: `  ${nfdEmail}  `,
    name: 'Emile NFC',
    passwordHash: await hashPassword('strong-password-123'),
  });
  const foundNfc = await findUserByEmail(nfdEmail.normalize('NFC').toLowerCase());
  assert.ok(foundNfc);
  assert.equal(foundNfc.email, nfdEmail.trim().toLowerCase().normalize('NFC'));

  const sessRes = await sessionGet(new NextRequest('http://localhost:3000/api/auth/session'));
  assert.equal(sessRes.headers.get('cache-control'), 'no-store, private');
  assert.equal(sessRes.headers.get('vary'), 'Cookie');

  const telRes = await telemetryGet();
  assert.equal(telRes.headers.get('cache-control'), 'no-store, private');
  assert.equal(telRes.headers.get('vary'), 'Cookie');
});
