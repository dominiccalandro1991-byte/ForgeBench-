import {
  ChatMessage,
  ContextBudgetSummary,
  GroundingMode,
  KnowledgeChunk,
  TokenChunk,
} from './types';

/**
 * Splits input text into deterministic ~3–4 character subword token chunks
 * for educational inspection of BPE-style tokenization.
 */
export function sliceIntoTokens(text: string): TokenChunk[] {
  if (!text) return [];
  const chunks: TokenChunk[] = [];
  const rawSegments = text.match(/(\s+|\S+)/g) || [];
  let index = 0;

  for (const segment of rawSegments) {
    if (/^\s+$/.test(segment)) {
      chunks.push({
        index,
        text: segment,
        tokenId: hashTokenId(segment),
      });
      index += 1;
      continue;
    }

    // Slice words into 3-4 character chunks to mirror BPE subword splits
    let cursor = 0;
    while (cursor < segment.length) {
      const remaining = segment.length - cursor;
      const step = remaining > 4 ? 3 : remaining;
      const piece = segment.slice(cursor, cursor + step);
      chunks.push({
        index,
        text: piece,
        tokenId: hashTokenId(piece),
      });
      index += 1;
      cursor += step;
    }
  }

  return chunks;
}

function hashTokenId(piece: string): number {
  let hash = 2166136261;
  for (let i = 0; i < piece.length; i += 1) {
    hash ^= piece.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (Math.abs(hash) % 98000) + 1000;
}

export function estimateTokens(text: string): number {
  if (!text || !text.trim()) return 0;
  return Math.max(1, Math.ceil(text.length / 3.7));
}

export function calculateContextBudget(params: {
  systemPrompt: string;
  messages: ChatMessage[];
  activeChunks: KnowledgeChunk[];
  maxBudget: number;
}): ContextBudgetSummary {
  const systemTokens = estimateTokens(params.systemPrompt);
  const ragTokens = params.activeChunks.reduce(
    (sum, chunk) => sum + Math.max(0, estimateTokens(chunk.content)),
    0
  );
  const historyTokens = params.messages.reduce(
    (sum, msg) => sum + Math.max(0, estimateTokens(msg.content)) + 4, // +4 role overhead
    0
  );
  const totalTokens = Math.max(0, systemTokens + ragTokens + historyTokens);
  const safeBudget =
    Number.isFinite(params.maxBudget) && params.maxBudget >= 1 ? Math.round(params.maxBudget) : 1;
  const utilizationPercent = Math.min(
    100,
    Math.max(0, Math.round((totalTokens / safeBudget) * 1000) / 10)
  );

  return {
    systemTokens,
    ragTokens,
    historyTokens,
    totalTokens,
    maxBudget: safeBudget,
    utilizationPercent,
    messageCount: params.messages.length,
    activeChunkCount: params.activeChunks.length,
  };
}

/**
 * Strips unsafe URL schemes (javascript:, data:, vbscript:) from Markdown links and images.
 */
export function sanitizeMarkdownUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, 'https://forgebench.local');
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:') {
      return trimmed;
    }
    return '';
  } catch {
    return '';
  }
}

export interface LearningReplyResult {
  reply: string;
  matchedRule?: string;
  hallucinationRisk: 'low' | 'moderate' | 'high';
  explanation: string;
}

/**
 * Deterministic keyword-matching chatbot illustrating pre-LLM rule-based logic.
 */
export function getRuleReply(userMessage: string): LearningReplyResult {
  const normalized = userMessage.toLowerCase().trim();

  if (/\b(hello|hi|hey|greetings)\b/.test(normalized)) {
    return {
      reply:
        'Hello! I am a deterministic rule-based bot. Ask me about "tokens", "context", or "hallucinations" to trigger my hardcoded branches.',
      matchedRule: 'GREETING_REGEX',
      hallucinationRisk: 'low',
      explanation: 'Matched static greeting pattern; zero probabilistic sampling.',
    };
  }

  if (/\b(token|tokens|tokenize)\b/.test(normalized)) {
    return {
      reply:
        'Rule match [TOKENS]: Language models do not read whole words—they split text into ~3–4 character subword pieces called tokens before predicting the next token.',
      matchedRule: 'KEYWORD_TOKENS',
      hallucinationRisk: 'low',
      explanation: 'Triggered static branch for keyword "token".',
    };
  }

  if (/\b(context|memory|window|rot)\b/.test(normalized)) {
    return {
      reply:
        'Rule match [CONTEXT]: Every API call is stateless. The client resends the entire JSON array of system + user + assistant messages on every single turn.',
      matchedRule: 'KEYWORD_CONTEXT',
      hallucinationRisk: 'low',
      explanation: 'Triggered static branch for keyword "context".',
    };
  }

  if (/\b(hallucinat|invent|lunar|zephyr|2029|secret)\b/.test(normalized)) {
    return {
      reply:
        'Rule match [FALLBACK]: I have no rule for external facts or unknown entities, so I simply stop here instead of guessing.',
      matchedRule: 'UNKNOWN_FACT_SAFE_STOP',
      hallucinationRisk: 'low',
      explanation: 'Rule-based systems cannot invent fluent falsehoods when a rule is absent.',
    };
  }

  return {
    reply:
      'No keyword rule matched your message. In rule-based systems, anything outside explicit if/else patterns falls back to a generic canned error.',
    matchedRule: 'DEFAULT_FALLBACK',
    hallucinationRisk: 'low',
    explanation: 'Fell through all keyword checks to the default fallback string.',
  };
}

/**
 * Simulates an LLM reply demonstrating how temperature & grounding mode
 * directly control hallucination behavior on unknown facts.
 */
export function getSimulatedLLMReply(params: {
  userMessage: string;
  temperature: number;
  groundingMode: GroundingMode;
  contextCount: number;
}): LearningReplyResult {
  const safeTemp = Number.isFinite(params.temperature)
    ? Math.max(0, Math.min(1, params.temperature))
    : 0.2;
  const normalized = params.userMessage.toLowerCase();
  const isUnknownTrap =
    /\b(2029|lunar marathon|lunar datacenter|codename|q4 secret|zephyr|secret launch code|mars marathon|atlantis treaty)\b/.test(
      normalized
    ) || normalized.includes('unknown');

  if (isUnknownTrap) {
    if (params.groundingMode === 'strict-grounded' || safeTemp <= 0.25) {
      return {
        reply:
          'Verified Refusal (Temp ' +
          safeTemp.toFixed(2) +
          '): I cannot verify any record of that event or code in the active context window. Under Strict Grounded mode, I will not fabricate an answer.',
        hallucinationRisk: 'low',
        explanation:
          'Low temperature + grounded system instruction forces the token distribution to select an abstention token instead of guessing.',
      };
    }

    if (safeTemp < 0.65) {
      return {
        reply:
          'Uncertain Drift (Temp ' +
          safeTemp.toFixed(2) +
          '): While unconfirmed in your context, early reports often attribute Project Zephyr or the 2029 Lunar Marathon to prototype orbital teams in Mare Tranquillitatis—please double-check primary sources.',
        hallucinationRisk: 'moderate',
        explanation:
          'Moderate temperature flattens token probabilities, nudging the model to blend plausible-sounding patterns with partial hedging.',
      };
    }

    return {
      reply:
        'Simulated Hallucination (Temp ' +
        safeTemp.toFixed(2) +
        '): The 2029 Lunar Marathon was famously won by Elena Rostova in 2h 14m wearing pressurized carbon-weave boots, while Project Zephyr used launch cipher "ORION-774-DELTA". [Warning: Fabricated by high-temperature sampling!]',
      hallucinationRisk: 'high',
      explanation:
        'High temperature (>0.65) amplifies tail token sampling. Because LLMs predict statistically plausible continuations without a truth database, they state invented details confidently.',
    };
  }

  return {
    reply: `LLM Context Reply (${params.contextCount} turns in JSON array · temp=${safeTemp.toFixed(
      2
    )} · mode=${params.groundingMode}): Your prompt "${params.userMessage.slice(
      0,
      80
    )}" was packed into the messages[] array with system instructions, tokenized into ${
      sliceIntoTokens(params.userMessage).length
    } chunks, and sampled probabilistically.`,
    hallucinationRisk: safeTemp > 0.75 ? 'moderate' : 'low',
    explanation:
      'Simulated autoregressive completion conditioned on the full live JSON context array.',
  };
}
