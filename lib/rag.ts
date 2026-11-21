import { estimateTokens } from './tokenizer';
import {
  ChatMessage,
  CitationSource,
  GroundingGateResult,
  KnowledgeChunk,
} from './types';

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'is',
  'are',
  'was',
  'were',
  'in',
  'on',
  'at',
  'to',
  'for',
  'of',
  'with',
  'by',
  'from',
  'what',
  'how',
  'why',
  'when',
  'where',
  'who',
  'which',
  'that',
  'this',
  'these',
  'those',
  'it',
  'its',
  'as',
  'be',
  'can',
  'could',
  'should',
  'would',
  'do',
  'does',
  'did',
  'have',
  'has',
  'had',
  'not',
  'no',
  'yes',
  'we',
  'you',
  'they',
  'our',
  'your',
  'their',
]);

export function extractTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s._-]/g, ' ')
    .split(/[\s]+/)
    .map((w) => w.replace(/^[._-]+|[._-]+$/g, ''))
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w));
}

function extractSectionSummary(fullText: string, slice: string, cursor: number): string {
  // Look backward for nearest Markdown heading before cursor
  const prefix = fullText.slice(0, cursor + slice.length);
  const headingMatches = [...prefix.matchAll(/^#{1,4}\s+(.+)$/gm)];
  if (headingMatches.length > 0) {
    const latestHeading = headingMatches[headingMatches.length - 1][1].trim();
    if (latestHeading) {
      return latestHeading.slice(0, 72);
    }
  }
  // Fallback: extract concise lead clause from the slice itself
  const firstSentence = slice.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)[0] || slice;
  return firstSentence.slice(0, 68).trim() + (firstSentence.length > 68 ? '...' : '');
}

/**
 * Splits a document into overlapping searchable chunks and prepends
 * Contextual Chunk Headers ([Document: ... | Section: ...]) before indexing
 * so isolated chunks never lose document or section context.
 */
export function chunkDocument(params: {
  workspaceId: string;
  sourceName: string;
  rawText: string;
  chunkSize?: number;
  overlap?: number;
}): KnowledgeChunk[] {
  const chunkSize = params.chunkSize ?? 320;
  const overlap = Math.min(params.overlap ?? 60, Math.floor(chunkSize / 2));
  const cleaned = params.rawText.replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  const chunks: KnowledgeChunk[] = [];
  let cursor = 0;
  let part = 1;

  while (cursor < cleaned.length) {
    let end = Math.min(cleaned.length, cursor + chunkSize);
    if (end < cleaned.length) {
      const lastSpace = cleaned.lastIndexOf(' ', end);
      if (lastSpace > cursor + Math.floor(chunkSize * 0.5)) {
        end = lastSpace;
      }
    }

    const slice = cleaned.slice(cursor, end).trim();
    if (slice.length > 0) {
      const sectionSummary = extractSectionSummary(cleaned, slice, cursor);
      const contextualHeader = `[Document: ${params.sourceName} | Section: ${sectionSummary}]`;
      const enrichedContent = slice.startsWith('[Document:')
        ? slice
        : `${contextualHeader}\n${slice}`;

      chunks.push({
        id: `${params.workspaceId}-${Date.now()}-${part}-${Math.random()
          .toString(36)
          .slice(2, 6)}`,
        workspaceId: params.workspaceId,
        sourceName: `${params.sourceName} (part ${part})`,
        sectionSummary,
        content: enrichedContent,
        tokensEstimated: estimateTokens(enrichedContent),
        createdAt: new Date().toISOString(),
      });
      part += 1;
    }

    if (end >= cleaned.length) break;
    cursor = Math.max(cursor + 1, end - overlap);
  }

  return chunks;
}

export function formatShortChunkId(rawId: string): string {
  const cleaned = rawId.replace(/^chunk-/, '');
  if (cleaned.length <= 12) return cleaned;
  return `${cleaned.slice(0, 6)}-${cleaned.slice(-4)}`;
}

/**
 * Pluggable Semantic Embedder interface:
 * In-browser uses lightweight TF-IDF + char 3-gram cosine similarity;
 * Backend can plug in dense vector embeddings (e.g. pgvector / OpenAI embeddings).
 */
export interface SemanticEmbedder {
  name: string;
  embed(text: string, idfWeights?: Map<string, number>): Map<string, number>;
}

function buildTrigramAndWordVector(
  text: string,
  idfWeights?: Map<string, number>
): Map<string, number> {
  const vec = new Map<string, number>();
  const terms = extractTerms(text);

  // Word unigram + bigram features weighted by IDF
  for (let i = 0; i < terms.length; i += 1) {
    const term = terms[i];
    const idf = idfWeights?.get(term) ?? 1.0;
    vec.set(`w:${term}`, (vec.get(`w:${term}`) ?? 0) + idf);

    if (i < terms.length - 1) {
      const bigram = `${term}_${terms[i + 1]}`;
      vec.set(`b:${bigram}`, (vec.get(`b:${bigram}`) ?? 0) + 1.15);
    }
  }

  // Character 3-grams capture morphological / near-synonym overlap
  const normalized = text.toLowerCase().replace(/[^a-z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i <= normalized.length - 3; i += 1) {
    const tri = normalized.slice(i, i + 3);
    if (!tri.includes(' ')) {
      vec.set(`c:${tri}`, (vec.get(`c:${tri}`) ?? 0) + 0.25);
    }
  }

  return vec;
}

export const defaultBrowserSemanticEmbedder: SemanticEmbedder = {
  name: 'tfidf-ngram-cosine-v1',
  embed: buildTrigramAndWordVector,
};

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const val of a.values()) {
    normA += val * val;
  }
  for (const val of b.values()) {
    normB += val * val;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;

  const [smaller, larger] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, v] of smaller.entries()) {
    const other = larger.get(k);
    if (other !== undefined) {
      dot += v * other;
    }
  }
  return dot / denom;
}

/**
 * Exact Okapi BM25 ranking over indexed knowledge chunks.
 */
export function rankChunksBM25(
  query: string,
  chunks: KnowledgeChunk[],
  k1 = 1.5,
  b = 0.75
): Array<{ chunk: KnowledgeChunk; score: number; rank: number }> {
  const queryTerms = Array.from(new Set(extractTerms(query)));
  if (queryTerms.length === 0 || chunks.length === 0) return [];

  const docTokenLists = chunks.map((chunk) =>
    extractTerms(`${chunk.sourceName} ${chunk.sectionSummary || ''} ${chunk.content}`)
  );
  const N = chunks.length;
  const avgdl =
    docTokenLists.reduce((sum, list) => sum + list.length, 0) / Math.max(1, N);

  // Document frequency per query term
  const df = new Map<string, number>();
  for (const q of queryTerms) {
    let count = 0;
    for (const tokens of docTokenLists) {
      if (tokens.includes(q)) count += 1;
    }
    df.set(q, count);
  }

  const scored: Array<{ chunk: KnowledgeChunk; score: number }> = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const tokens = docTokenLists[i];
    const docLen = Math.max(1, tokens.length);
    const tfMap = new Map<string, number>();
    for (const tok of tokens) {
      tfMap.set(tok, (tfMap.get(tok) ?? 0) + 1);
    }

    let bm25Score = 0;
    for (const q of queryTerms) {
      const tf = tfMap.get(q) ?? 0;
      if (tf === 0) continue;
      const nq = df.get(q) ?? 0;
      const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1);
      const tfNorm =
        (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (docLen / Math.max(1, avgdl))));
      bm25Score += idf * tfNorm;
    }

    if (bm25Score > 0) {
      scored.push({ chunk: chunks[i], score: Math.round(bm25Score * 10000) / 10000 });
    }
  }

  return scored
    .sort((a, bScore) => bScore.score - a.score)
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

/**
 * Semantic cosine similarity ranking (lightweight TF-IDF + char 3-gram cosine in-browser).
 */
export function rankChunksSemantic(
  query: string,
  chunks: KnowledgeChunk[],
  embedder: SemanticEmbedder = defaultBrowserSemanticEmbedder
): Array<{ chunk: KnowledgeChunk; score: number; rank: number }> {
  if (!query.trim() || chunks.length === 0) return [];

  // Compute corpus IDF weights for word weighting
  const N = chunks.length;
  const docTermSets = chunks.map(
    (c) => new Set(extractTerms(`${c.sourceName} ${c.sectionSummary || ''} ${c.content}`))
  );
  const idfWeights = new Map<string, number>();
  for (const termSet of docTermSets) {
    for (const term of termSet) {
      idfWeights.set(term, (idfWeights.get(term) ?? 0) + 1);
    }
  }
  for (const [term, df] of idfWeights.entries()) {
    idfWeights.set(term, Math.log((N + 1) / (df + 0.5)) + 1);
  }

  const queryVec = embedder.embed(query, idfWeights);
  const scored: Array<{ chunk: KnowledgeChunk; score: number }> = [];

  for (const chunk of chunks) {
    const docVec = embedder.embed(
      `${chunk.sourceName} ${chunk.sectionSummary || ''} ${chunk.content}`,
      idfWeights
    );
    const sim = cosineSimilarity(queryVec, docVec);
    if (sim > 0.05) {
      scored.push({ chunk, score: Math.round(sim * 10000) / 10000 });
    }
  }

  return scored
    .sort((a, bScore) => bScore.score - a.score)
    .map((entry, idx) => ({ ...entry, rank: idx + 1 }));
}

/**
 * Hybrid Dense/Semantic + BM25 RAG with Reciprocal Rank Fusion (RRF):
 *   RRF_score(doc) = 1 / (60 + rank_BM25(doc)) + 1 / (60 + rank_Semantic(doc))
 */
export function retrieveRelevantChunks(
  query: string,
  chunks: KnowledgeChunk[],
  topK = 3,
  embedder: SemanticEmbedder = defaultBrowserSemanticEmbedder
): CitationSource[] {
  if (!query.trim() || chunks.length === 0) return [];

  const bm25Ranked = rankChunksBM25(query, chunks);
  const semanticRanked = rankChunksSemantic(query, chunks, embedder);

  const bm25Map = new Map(bm25Ranked.map((entry) => [entry.chunk.id, entry]));
  const semanticMap = new Map(semanticRanked.map((entry) => [entry.chunk.id, entry]));

  const RRF_K = 60;
  const fused: Array<{
    chunk: KnowledgeChunk;
    rrfScore: number;
    bm25Rank: number | null;
    bm25Score: number;
    semanticRank: number | null;
    semanticScore: number;
  }> = [];

  for (const chunk of chunks) {
    const bm25Hit = bm25Map.get(chunk.id);
    const semHit = semanticMap.get(chunk.id);
    if (!bm25Hit && !semHit) continue;

    const bm25Contrib = bm25Hit ? 1 / (RRF_K + bm25Hit.rank) : 0;
    const semanticContrib = semHit ? 1 / (RRF_K + semHit.rank) : 0;
    const rrfScore = Math.round((bm25Contrib + semanticContrib) * 100000) / 100000;

    fused.push({
      chunk,
      rrfScore,
      bm25Rank: bm25Hit ? bm25Hit.rank : null,
      bm25Score: bm25Hit ? bm25Hit.score : 0,
      semanticRank: semHit ? semHit.rank : null,
      semanticScore: semHit ? semHit.score : 0,
    });
  }

  return fused
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, topK)
    .map((entry, idx) => {
      const chunkId = formatShortChunkId(entry.chunk.id);
      const headerMatch = entry.chunk.content.match(/^(\[Document:[^\n]+\])\n/);
      return {
        id: entry.chunk.id,
        chunkId,
        index: idx + 1,
        title: entry.chunk.sourceName,
        sectionHeader: entry.chunk.sectionSummary || (headerMatch ? headerMatch[1] : undefined),
        snippet: entry.chunk.content,
        origin: 'rag-chunk',
        score: entry.rrfScore,
        rrfScore: entry.rrfScore,
        bm25Rank: entry.bm25Rank,
        bm25Score: entry.bm25Score,
        semanticRank: entry.semanticRank,
        semanticScore: entry.semanticScore,
      };
    });
}

/**
 * Grounding Confidence Gate:
 * Computes lexical + bigram support between generated claims and retrieved RRF chunks.
 * Flags unsupported factual sentences as "[Unverified — not in attached sources]".
 */
export function verifyGroundingConfidence(
  generatedText: string,
  sources: CitationSource[]
): GroundingGateResult {
  const trimmed = (generatedText || '').trim();
  if (!trimmed) {
    return {
      confidenceScore: 0,
      supportedCount: 0,
      totalClaims: 0,
      unverifiedClaims: [],
      annotatedText: '',
    };
  }

  // Strip fenced code blocks when checking prose claims, preserving original text cleanly
  const withoutCode = trimmed.replace(/```[\s\S]*?```/g, ' ');
  const candidateLines = withoutCode
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('*Note:'));

  const sentences = candidateLines
    .flatMap((line) => line.split(/(?<=[.!?])(?:\s+(?!\[Unverified))/))
    .map((s) => s.replace(/^[-*\d.]+\s*/, '').trim())
    .filter((s) => s.length >= 24);

  // Clean abstentions are compliant grounded responses
  const isAbstention =
    /cannot verify|not in (the )?(attached )?(context|sources)|missing evidence|unable to verify/i.test(
      trimmed
    );

  if (sentences.length === 0) {
    return {
      confidenceScore: isAbstention || sources.length > 0 ? 1 : 0.5,
      supportedCount: isAbstention ? 1 : 0,
      totalClaims: isAbstention ? 1 : 0,
      unverifiedClaims: [],
      annotatedText: trimmed,
    };
  }

  const corpusTerms = new Set(
    sources.flatMap((s) => extractTerms(`${s.title} ${s.sectionHeader || ''} ${s.snippet}`))
  );

  let supportedCount = 0;
  const unverifiedClaims: string[] = [];
  let annotatedText = trimmed;

  for (const sentence of sentences) {
    // Explicit abstention or router/citation framing lines count as safe
    if (
      /cannot verify|not in attached sources|missing evidence|switch to \*\*creative\*\*|^based on the attached workspace knowledge chunk|^cascade routing decision:/i.test(
        sentence
      )
    ) {
      if (/\[Unverified\s*[—-]\s*not in attached sources\]/i.test(sentence)) {
        unverifiedClaims.push(sentence);
      } else {
        supportedCount += 1;
      }
      continue;
    }

    const claimTerms = Array.from(new Set(extractTerms(sentence)));
    if (claimTerms.length === 0) {
      supportedCount += 1;
      continue;
    }

    const overlapCount = claimTerms.filter((t) => corpusTerms.has(t)).length;
    const overlapRatio = overlapCount / claimTerms.length;
    const hasValidChunkRef =
      sources.length > 0 && /(\[Chunk #[\w-]+\]|\[\d+\])/.test(sentence) && overlapRatio >= 0.14;

    const isSupported =
      sources.length > 0 && (overlapRatio >= 0.26 || hasValidChunkRef);

    if (isSupported) {
      supportedCount += 1;
    } else {
      unverifiedClaims.push(sentence);
      if (
        annotatedText.includes(sentence) &&
        !annotatedText.includes(`${sentence} [Unverified — not in attached sources]`)
      ) {
        annotatedText = annotatedText.replace(
          sentence,
          `${sentence} [Unverified — not in attached sources]`
        );
      }
    }
  }

  const totalClaims = sentences.length;
  const confidenceScore =
    totalClaims === 0
      ? 1
      : Math.round((supportedCount / totalClaims) * 1000) / 1000;

  return {
    confidenceScore,
    supportedCount,
    totalClaims,
    unverifiedClaims,
    annotatedText,
  };
}

export interface ResearchPlan {
  queries: string[];
  sources: CitationSource[];
  unverifiedGaps: string[];
}

const BUILTIN_VERIFIED_FACTS: Array<{
  keywords: string[];
  title: string;
  snippet: string;
}> = [
  {
    keywords: ['openrouter', 'llama', 'qwen', 'deepseek', 'mistral', 'open-weight', 'free', 'pareto', 'router'],
    title: 'OpenRouter Open-Weight Model Routing Spec',
    snippet:
      '[Document: OpenRouter Routing Spec | Section: Free Open-Weight Tiers] OpenRouter exposes an OpenAI-compatible /api/v1/chat/completions endpoint supporting free open-weight tiers (:free suffix) including Llama 3.3 70B, Qwen 2.5 72B, Mistral Small 3.1, Gemma 3 27B, and DeepSeek R1 with automatic HTTP 429 cascade failover.',
  },
  {
    keywords: ['rag', 'chunk', 'retrieval', 'hallucination', 'grounding', 'citation', 'bm25', 'rrf', 'hybrid'],
    title: 'Hybrid BM25 + RRF Grounding Architecture',
    snippet:
      '[Document: Grounding Spec | Section: Hybrid RRF & Confidence Gate] Combining Okapi BM25, semantic cosine similarity, Reciprocal Rank Fusion (1/(60+rank)), contextual chunk headers, and low sampling temperatures (0.0–0.2) cuts unsupported claims and surfaces [Chunk #ID] citations.',
  },
  {
    keywords: ['lora', 'fine-tuning', 'jsonl', 'dataset', 'training'],
    title: 'LoRA Supervised Fine-Tuning JSONL Format',
    snippet:
      '[Document: Fine-Tuning Spec | Section: JSONL Export] Standard instruction fine-tuning pipelines (Together, Hugging Face TRL, RunPod Axolotl) consume newline-delimited JSON objects containing a messages array of system, user, and assistant turns.',
  },
  {
    keywords: ['context', 'rot', 'token', 'budget', 'workspace'],
    title: 'Context Window Isolation & Budget Control',
    snippet:
      '[Document: Context Hygiene Spec | Section: Workspace Isolation] Isolating chat threads per workspace prevents stale conversation history from diluting system instructions and overflowing token budgets.',
  },
];

/**
 * Generates a 3-step Deep Research plan and gathers Hybrid RRF RAG + verified sources.
 */
export function buildDeepResearchPlan(
  topic: string,
  workspaceChunks: KnowledgeChunk[]
): ResearchPlan {
  const trimmed = topic.trim();
  const terms = extractTerms(trimmed);
  const queries = [
    `Core definition & verified evidence for: ${trimmed}`,
    `Constraints, architecture & failure modes of ${terms.slice(0, 3).join(' ') || trimmed}`,
    `Unverified assumptions and missing citations in ${trimmed}`,
  ];

  const ragSources = retrieveRelevantChunks(trimmed, workspaceChunks, 4);
  const builtinMatches: CitationSource[] = BUILTIN_VERIFIED_FACTS.filter((fact) =>
    terms.some((t) => fact.keywords.some((k) => k.includes(t) || t.includes(k)))
  ).map((fact, idx) => ({
    id: `builtin-${idx + 1}`,
    chunkId: `verified-${idx + 1}`,
    index: ragSources.length + idx + 1,
    title: fact.title,
    snippet: fact.snippet,
    origin: 'research-source',
    score: 0.0312,
    rrfScore: 0.0312,
    bm25Rank: idx + 1,
    semanticRank: idx + 1,
  }));

  const sources = [...ragSources, ...builtinMatches];
  const unverifiedGaps: string[] = [];

  if (ragSources.length === 0) {
    unverifiedGaps.push(
      'No matching documents found in your workspace Local RAG Knowledge Base; attach project docs in Agent Studio for domain-specific verification.'
    );
  }
  if (sources.length === 0) {
    unverifiedGaps.push(
      `Live web search is not attached in offline sandbox mode, and no workspace chunks matched "${trimmed}". Claims beyond attached context cannot be independently verified.`
    );
  }

  return { queries, sources, unverifiedGaps };
}

/**
 * Converts curated messages or golden Q&A pairs into standard OpenAI/TRL JSONL format.
 */
export function exportToJsonl(params: {
  systemPrompt: string;
  messages: ChatMessage[];
  goldenPairs: Array<{ user: string; assistant: string }>;
}): string {
  const records: string[] = [];
  const systemMsg = {
    role: 'system',
    content: params.systemPrompt.trim() || 'You are a helpful, strictly grounded AI assistant.',
  };

  for (let i = 0; i < params.messages.length - 1; i += 1) {
    const current = params.messages[i];
    const next = params.messages[i + 1];
    if (current.role === 'user' && next.role === 'assistant') {
      records.push(
        JSON.stringify({
          messages: [
            systemMsg,
            { role: 'user', content: current.content },
            { role: 'assistant', content: next.content },
          ],
        })
      );
    }
  }

  for (const pair of params.goldenPairs) {
    if (pair.user.trim() && pair.assistant.trim()) {
      records.push(
        JSON.stringify({
          messages: [
            systemMsg,
            { role: 'user', content: pair.user.trim() },
            { role: 'assistant', content: pair.assistant.trim() },
          ],
        })
      );
    }
  }

  return records.join('\n');
}
