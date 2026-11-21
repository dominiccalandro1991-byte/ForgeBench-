import { UserTier } from './types';

/**
 * Production-ready PostgreSQL / Supabase SQL schema specification
 * for ForgeBench persistent storage, RBAC, RAG chunks, and usage metering.
 */
export const POSTGRES_SCHEMA_SQL = `-- ForgeBench PostgreSQL / Supabase Schema
-- Run via Supabase SQL editor or psql migration runner

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
-- Optional for vector embeddings if upgrading beyond lexical RAG:
-- CREATE EXTENSION IF NOT EXISTS "vector";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'Free' CHECK (role IN ('Free', 'Pro', 'Builder')),
  monthly_token_quota INTEGER NOT NULL DEFAULT 150000 CHECK (monthly_token_quota > 0),
  stripe_customer_id TEXT,
  subscription_status TEXT NOT NULL DEFAULT 'inactive' CHECK (subscription_status IN ('inactive', 'active', 'past_due')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  domain TEXT NOT NULL DEFAULT 'Custom',
  pinned_system_prompt TEXT NOT NULL DEFAULT '',
  grounding_mode TEXT NOT NULL DEFAULT 'strict-grounded' CHECK (grounding_mode IN ('strict-grounded', 'creative')),
  temperature NUMERIC(3,2) NOT NULL DEFAULT 0.20 CHECK (temperature >= 0 AND temperature <= 1),
  selected_model_id TEXT NOT NULL DEFAULT 'meta-llama/llama-3.3-70b-instruct:free',
  max_token_budget INTEGER NOT NULL DEFAULT 8192 CHECK (max_token_budget > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  branch_name TEXT NOT NULL DEFAULT 'Main',
  parent_message_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant')),
  content TEXT NOT NULL,
  model_id TEXT,
  tokens_estimated INTEGER NOT NULL DEFAULT 0 CHECK (tokens_estimated >= 0),
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL,
  content TEXT NOT NULL,
  tokens_estimated INTEGER NOT NULL DEFAULT 0 CHECK (tokens_estimated >= 0),
  -- embedding vector(1536), -- Enable when pgvector is active
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS custom_agents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  schema_version TEXT NOT NULL DEFAULT '1.0',
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  model TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  temperature NUMERIC(3,2) NOT NULL DEFAULT 0.20 CHECK (temperature >= 0 AND temperature <= 1),
  grounding_mode TEXT NOT NULL DEFAULT 'strict-grounded' CHECK (grounding_mode IN ('strict-grounded', 'creative')),
  tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  guardrails JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id UUID REFERENCES workspaces(id) ON DELETE SET NULL,
  model_id TEXT NOT NULL,
  prompt_tokens INTEGER NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
  completion_tokens INTEGER NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
  estimated_cost_usd NUMERIC(10,6) NOT NULL DEFAULT 0.000000 CHECK (estimated_cost_usd >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspaces_user_workspace_created ON workspaces(user_id, id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_knowledge_workspace ON knowledge_chunks(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_custom_agents_user_workspace_created ON custom_agents(user_id, workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_user_workspace_created ON usage_ledger(user_id, workspace_id, created_at DESC);
`;

export interface StoredUserRecord {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  role: UserTier;
  tokensUsedThisCycle: number;
  monthlyTokenQuota: number;
  subscriptionStatus: 'inactive' | 'active' | 'past_due';
  createdAt: string;
}

export interface UsageLedgerEntry {
  id: string;
  userId: string;
  workspaceId: string;
  modelId: string;
  promptTokens: number;
  completionTokens: number;
  createdAt: string;
}

export const TIER_QUOTAS: Record<UserTier, number> = {
  Free: 150_000,
  Pro: 2_500_000,
  Builder: 10_000_000,
};

// Server-side in-memory store (backed by globalThis so Next.js dev route reloads share state)
interface ServerStoreState {
  usersByEmail: Map<string, StoredUserRecord>;
  usersById: Map<string, StoredUserRecord>;
  usageLedger: UsageLedgerEntry[];
}

const globalForStore = globalThis as unknown as { __forgeBenchStore?: ServerStoreState };

if (!globalForStore.__forgeBenchStore) {
  globalForStore.__forgeBenchStore = {
    usersByEmail: new Map(),
    usersById: new Map(),
    usageLedger: [],
  };
}

export const serverStore = globalForStore.__forgeBenchStore;
