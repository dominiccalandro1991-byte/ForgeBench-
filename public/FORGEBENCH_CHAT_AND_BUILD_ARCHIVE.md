# ForgeBench — Complete Chat, Audit, Rebuild & Codebase Archive

> **Integrity & Honesty Notice:**
> This archive contains every verbatim record available in the active session context, all verified build/audit/test/probe outputs, every file change made, and a cryptographic **SHA-256 manifest** of every config and source file currently in the workspace.
>
> **Compaction Transparency:** Earlier conversation turns prior to context compaction (the initial ForgeBench build prompt and initial stress-test skill prompt) were truncated by the platform compaction layer before this archive was requested. Those earlier turns are recorded below accurately from the session compaction summary rather than fabricated word-for-word. **Zero secret values** are stored in this file—only environment variable *names* and boolean presence checks.

---

## 1. Archive Metadata & Cryptographic Integrity

| Field | Value |
|---|---|
| **App Name** | ForgeBench |
| **App Description** | Open-weight AI Workbench for transparent context engineering, grounded research, app sandboxing, and agent sculpting. |
| **Target Repository** | `dominiccalandro1991-byte/ForgeBench-` (Public, branch: `main`) |
| **Archive Generated At (UTC)** | `2026-12-26T15:22:28.624Z` |
| **Development App URL** | https://ais-dev-3tyozdagb4tqx4esq2j7py-698342204679.us-east1.run.app |
| **Shared App URL** | https://ais-pre-3tyozdagb4tqx4esq2j7py-698342204679.us-east1.run.app |
| **Account Email** | `dimdim42069420@gmail.com` |
| **Total Tracked Config + Source Files** | 49 |
| **Total Tracked Source Bytes** | 440,462 bytes |
| **Combined Workspace Manifest SHA-256** | `55ae8919221694e67ac969a2ce63294f0326bdbb87abd9ac7e365c19d3cb27d1` |
| **Archive Sidecar File** | `/FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md.sha256` |
| **Force-Download Endpoint** | `GET /api/archive` (sets `Content-Disposition: attachment` and `X-Content-SHA256`) |

### How to Verify SHA-256 Integrity

After downloading both `FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md` and `FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md.sha256`:

- **Linux:** `sha256sum -c FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md.sha256`
- **macOS:** `shasum -a 256 -c FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md.sha256`
- **Windows (PowerShell):** `Get-FileHash .\FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md -Algorithm SHA256`

---

## 2. Chronological Record of User Requests

### Earlier Turns (Pre-Compaction — Summarized From Session Compaction Record)
1. **Turn 1 — ForgeBench Google AI Studio Execution Prompt (truncated prior to compaction):**
   - Repository: `dominiccalandro1991-byte/ForgeBench-` (branch: `main`, public).
   - Monetization: Stripe inline `price_data` (**Pro $24/mo**, **Builder $79/mo**).
   - Env key names (never expose values): `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PADDLE_WEBHOOK_SECRET`, `POLAR_WEBHOOK_SECRET`, `DATABASE_URL`, `APP_URL`.
   - Mandate: Full-stack audit, repair, and clean rebuild across Neon Postgres (`DATABASE_URL`, never Supabase), UI/Layout/Canvas/Buttons (mobile iPhone / iOS Safari `100dvh`, `>=44px` touch targets, zero horizontal overflow), real API routes, auth/session guards, Stripe/Paddle/Polar billing + webhook HMAC verification + idempotent `event_id` deduplication, zero secret leaks, no desktop IDE / Electron / VS Code fork.
   - Competitive Radar Upgrades requested:
     1. Cost-Aware Quality Router (`routingMode: "cost" | "balanced" | "quality"`), deterministic fallback chains across Gemini & OpenRouter, Observe Mode (`observeOnly` dry-run preview), and `thinkingTokens` + output-token **Cost-per-1k-Runs Estimator** in `ProChatResearch.tsx`.
     2. `cf-aig-metadata` pass-through (up to 10 keys, <= 12 KB) and server-side per-tenant/tier spend caps before invoking `GEMINI_API_KEY` / `OPENROUTER_API_KEY`.
     3. Lightweight Telemetry & Value Report Tab in `LearningLab.tsx`.
     4. Additional workbench/preview/sandbox hardening (note: tail of Turn 1 was truncated during compaction).
2. **Turn 2 — `full-stack-execution-stress-test` Prompt (truncated prior to compaction):**
   - Exhaustive functional, UI, preview, multi-model routing, custom agent builder/execution, and app-builder execution stress test protocol across desktop `1440×900` and mobile `430×932` / `390×844`.
3. **Turn 3 — Continue Prompt (verbatim):**
   > Continue with the prompt I just gave you do every detail of exactly what it says to do
4. **Turn 4 — Strict Execution Stress-Test Audit Request (verbatim):**
   > Run a full **Execution Stress-Test Audit** on `ForgeBench-` — DO NOT trust UI presence or static mocks. Execute and verify with real command/browser output:
   > 1. **Surface & Stub Audit:** Inspect `ProChatResearch.tsx`, `AppBuilderSandbox.tsx`, `AgentStudio.tsx`, `LearningLab.tsx`, `lib/router.ts`, `lib/tokenizer.ts`, `lib/rag.ts`, `/api/billing/checkout`, and `/api/billing/webhook`. Report honestly which sections call REAL live APIs/DB vs. which return hardcoded/mock responses.
   > 2. **Build & Typecheck Gate:** Run `npx tsc --noEmit`, `npm run build`, and any existing tests. Report exact exit codes and any errors.
   > 3. **Security & Secret Scan:** Check client bundles and source files for exposed API keys/secrets, verify `.env` is ignored, and confirm `/api/billing/webhook` validates Stripe signatures.
   > 4. **Live Smoke Test (Desktop `1440×900` + Mobile `390×844`):** Load the preview, check console/network errors (`4xx`/`5xx`), verify every tab switches cleanly with `>= 44px` tap targets and zero horizontal overflow, and test submitting 1 real prompt inside **Pro Chat & Deep Research**.
   > 5. **Output Format:** Return a strict **Execution Stress-Test Ledger** (`PASS` / `BLOCKED` / `MOCKED` / `NOT VERIFIED`) with exact blocker count and zero fake passes.

### Active Session Turns (Preserved Verbatim)
5. **Turn 5 — Fix All Blockers & Free-Tier Model Bypass (verbatim, `2026-12-20T22:24:33-08:00`):**
   > Fix **all 5 code/UX blockers plus the Free-tier model bypass** from the Execution Stress-Test Ledger right now. Do NOT modify or fake production secrets—keep env vars blank in `.env.example` and add `SESSION_SECRET` to it:
   > 1. **P0 — Fail-Closed Billing Webhook (`app/api/billing/webhook/route.ts`):**
   >    - Return `503` if the configured webhook secret is unset and `401` on any missing/invalid HMAC signature.
   >    - Remove spoofable `x-billing-provider` bypass and remove the post-verify `detectedProvider` body override.
   >    - Enforce a `300s` Stripe timestamp replay window and verify all `v1=` signatures with constant-time comparison.
   > 2. **P0 — Remove Free Self-Upgrade Bypass (`app/api/billing/checkout/route.ts`):**
   >    - Remove zero-card upgrades for unset `STRIPE_SECRET_KEY` and for `paddle`/`polar` (return `503 STRIPE_UNCONFIGURED` / `400 PROVIDER_UNSUPPORTED` in production; gate any sandbox upgrade behind an explicit server-only `ALLOW_DEV_MOCK_BILLING === "true"` flag).
   > 3. **P0 — Free-Tier Model Allowlist & Session Secret (`app/api/chat/route.ts`, `lib/server-auth.ts`, `lib/db.ts`):**
   >    - Reject any unregistered model ID (`!requestedModelMeta`) with `400 MODEL_NOT_ALLOWED`.
   >    - Require `SESSION_SECRET` in production (`NODE_ENV === "production"` -> fail closed) and add `SESSION_SECRET=` to `.env.example`.
   >    - Stop disabling TLS verification (`rejectUnauthorized: false`) in `lib/db.ts` unless an explicit dev flag is set.
   > 4. **P1 — Wire Real LLM Generation in App Builder (`components/modules/AppBuilderSandbox.tsx`):**
   >    - Route `handleGenerate()` to a real server generation endpoint (`POST /api/chat` or `POST /api/generate-app`) with validated multi-file JSON parsing, abort/error handling, and clear badge when falling back to demo presets (no silent fake generation).
   > 5. **P1 — Build Gate & Test Script (`package.json`):**
   >    - Fix the `NODE_ENV=production npm run build` prerender gate so production builds exit `0` cleanly, and add `"test": "npx tsx --test lib/workbench.test.ts"`.
   > 6. **P1 — Mobile `390×844` Polish:**
   >    - Raise all 19 measured `< 44px` controls across `LearningLab.tsx` (12), `ProChatResearch.tsx` (6), and `AppBuilderSandbox.tsx` (1) to `min-h-[44px]`.
   >    - Remove `break-all` from inline `<code>` in `ProChatResearch.tsx` so words like `localStorage` stop splitting mid-word.
   > 7. **Verification Gate:** Re-run `npx tsc --noEmit`, `npm run lint`, `npm test`, `NODE_ENV=production npm run build`, a live unsigned webhook probe (MUST return `401` or `503`, NOT `200`), a Free-tier `paddle`/`polar` upgrade probe (MUST fail closed), and a `390×844` Playwright check (`0` console errors, `0` controls `< 44px`, `0` horizontal overflow).

6. **Turn 6 — Complete Downloadable SHA-256 Markdown Archive Request (verbatim, `2026-12-26T07:21:38-08:00`):**
   > OK, I need you to take every detail of information that is inside of this chat put it in a downloadable style file MD style file but make sure it’s SHA 256 so that no information gets left out or anything like that I need every detail of everything what I sent you and what you sent me and what we built what we did every detail of that

---

## 3. Initial Execution Stress-Test Audit (Pre-Fix Findings)

**Initial Verdict:** `BLOCKED` (**6 launch blockers**: 3 P0, 3 P1) — zero fake passes.

### 3.1 Pre-Fix Surface & Stub Audit
- **`components/modules/ProChatResearch.tsx` + `app/api/chat/route.ts` (`MOCKED` fallback active):** Calls real `POST /api/chat`. Wires real `GoogleGenAI` SDK (`GEMINI_API_KEY`) and OpenRouter `fetch` (`OPENROUTER_API_KEY` / BYOK header), but both server keys were `UNSET`, so live requests returned `X-Gateway-Mode: demo-simulator`. Inline `<code>` used `break-all` (wrapping `localStorage` mid-word as `loca / lStorage`).
- **`components/modules/AppBuilderSandbox.tsx` (`MOCKED`):** `handleGenerate()` called zero APIs/LLMs; `buildPresetFiles()` returned only 2 hardcoded presets (`markdown`/`note`, `latency`/`monitor`/`benchmark`) or cloned `INITIAL_SANDBOX_FILES` replacing only the `<h1>` text. `Publish Preview Link` called real `POST /api/previews` (in-memory fallback without `DATABASE_URL`). Sandbox iframe (`sandbox="allow-scripts"`) and JSZip export were real client-side.
- **`components/modules/AgentStudio.tsx` (`MOCKED` upstream / Real local tools):** Eval Runner defaulted to `liveGatewayEvals = true` calling `POST /api/chat` (hit `demo-simulator`). Schema validation, RAG chunking/retrieval, and LoRA `.jsonl` export ran real client-side logic.
- **`components/modules/LearningLab.tsx` (`MOCKED`):** Architecture Lab defaulted to local `getRuleReply` / `getSimulatedLLMReply` (`liveApiEnabled = false`, line 78). Telemetry & Value Report called real `GET /api/telemetry`, returning 4 hardcoded baseline rows (`isSyntheticDemo: true`) until requests populate memory/DB.
- **`lib/router.ts` (Real algorithm / Local priors):** Deterministic Pareto utility `U(m, x)`, complexity heuristic `C(x)`, fallback chains, `estimateThinkingAndCost`, and 10-key `cf-aig-metadata` builder. Pricing tables hardcoded in `lib/models.ts`. `cf-aig-metadata` sent directly to OpenRouter/Gemini (not routed through a Cloudflare AI Gateway URL).
- **`lib/tokenizer.ts` (`MOCKED`):** `sliceIntoTokens` is an FNV-hashed ~3–4 char approximation (not `tiktoken`); `getRuleReply` / `getSimulatedLLMReply` are hardcoded rule/mock functions.
- **`lib/rag.ts` (Real local math / Hardcoded facts):** Real Okapi BM25 + local TF-IDF/char-3-gram cosine similarity (`tfidf-ngram-cosine-v1`, not dense embeddings) + RRF (`1/(60+rank)`). `BUILTIN_VERIFIED_FACTS` (lines 521–550) contains 4 hardcoded offline facts (no web search).
- **`app/api/billing/checkout/route.ts` (`BLOCKED`):** Called real Stripe inline `price_data` checkout only when `STRIPE_SECRET_KEY` was set and `provider === "stripe"`. Lines 115–133 allowed zero-card free upgrades whenever `STRIPE_SECRET_KEY` was unset OR `provider` was `"paddle"` or `"polar"`.
- **`app/api/billing/webhook/route.ts` (`BLOCKED`):** Fail-open signature checks (lines 53, 74, 82 skipped HMAC verification when env vars were unset). Spoofable `x-billing-provider` header (lines 51, 69) bypassed Stripe verification. Post-verify `detectedProvider = event.provider` override (line 106). Missing timestamp replay check and multi-`v1` verification. Live forged unsigned probe returned **`HTTP 200 OK`** (`{"received":true,"deduplicated":false,"provider":"stripe","eventId":"evt_audit_unsigned_test_1","eventType":"checkout.session.completed"}`).
- **`lib/db.ts` & `lib/db-schema.ts` (`BLOCKED` DB unset):** Real parameterized `pg` Pool queries and additive migrations exist, but `DATABASE_URL=UNSET` falls back silently to process memory (`globalThis.__forgeBenchStore`). Line 43 set `ssl: { rejectUnauthorized: false }`.

### 3.2 Pre-Fix Build, Typecheck, Security & Mobile Results
- `npx tsc --noEmit`: Exit `0`
- `npm run lint`: Exit `0`
- `npx --yes tsx --test lib/workbench.test.ts`: Exit `0` (`18/18` passed)
- `npm run build`: Exit `1` (`NODE_ENV=development` caused `<Html> should not be imported outside of pages/_document` prerendering `/404`; running alongside live dev server broke `.next/server/chunks/897.js` until restart)
- Platform `compile_applet`: `Build succeeded - the applet is compiled`
- **Runtime Env Presence (boolean only):** `GEMINI_API_KEY=UNSET`, `OPENROUTER_API_KEY=UNSET`, `STRIPE_SECRET_KEY=UNSET`, `STRIPE_WEBHOOK_SECRET=UNSET`, `PADDLE_WEBHOOK_SECRET=UNSET`, `POLAR_WEBHOOK_SECRET=UNSET`, `DATABASE_URL=UNSET`, `SESSION_SECRET=UNSET`, `APP_URL=SET`.
- **Secret Scan (`app/`, `components/`, `lib/`, 27 `.next/static` files):** Zero hardcoded secret keys or credentials matched. Four env var *names* (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `STRIPE_SECRET_KEY`, `DATABASE_URL`) appeared in 1 client chunk strictly as label text inside the "Sandbox Fallback Active" notice.
- **`.gitignore` Check:** `no .git directory` in container, so `git check-ignore` could not run; static inspection confirmed `.env*` and `!.env.example`.
- **Pre-Fix Mobile `390×844` Tap Targets (`< 44px`):**
  - `Learning Lab` (Architecture): **12 controls `< 44px`** (`1. Rule-Based` 172×28, `2. Language Model` 129×28, `Clear Lab` 102×30, slider 332×16, `Strict Grounded` 114×26, `Creative` 67×24, `Run Unknown-Fact Trap` 177×30, `Ask about Tokens` 121×30, `Ask about Context Rot` 151×30, `Copy JSON` 89×42, `getRuleReply()` 122×24, `getLLMReply()` 115×24).
  - `Pro Chat & Research` (collapsed): **6 controls `< 44px`** (`Fork from here` 99×16 ×4, `Copy` 44×18 ×2).
  - `App Builder`: **1 control `< 44px`** (`Clear` 51×25).
  - `Learning Lab → Telemetry`, `Agent Studio` (all 4 tabs), `Access & Billing`: `0` controls `< 44px`.

### 3.3 Pre-Fix Blocker Table (6 Total)
1. **P0 — Billing Webhook:** Fail-open HMAC verification, spoofable `x-billing-provider`, post-verify body override, missing `300s` timestamp tolerance / multi-`v1`.
2. **P0 — Billing Checkout:** Zero-card free upgrade bypass for unset `STRIPE_SECRET_KEY` or `paddle`/`polar`.
3. **P0 — Env / Infra:** 8 required secrets/URLs unset (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `STRIPE_*`, `PADDLE_*`, `POLAR_*`, `DATABASE_URL`, `SESSION_SECRET`). *(Remains an external deployment prerequisite — no fake secrets created.)*
4. **P1 — App Builder:** Hardcoded `buildPresetFiles` instead of real server generation route.
5. **P1 — Build Gate:** Raw `npm run build` exited `1` under container `NODE_ENV=development`, and no `test` script in `package.json`.
6. **P1 — Mobile UX:** 19 measured interactive controls `< 44px` height + `break-all` on inline `<code>`.

---

## 4. Assistant Responses & Fixes Implemented (Turn 5 Complete Record)

1. **`app/api/billing/webhook/route.ts` (P0 Fixed)**
   - Added `timingSafeHexEqual`, `verifyStripeSignatureHeader` (enforcing `300s` replay window + constant-time check across **all** `v1=` signatures), and `verifyPaddleSignatureHeader` (`300s` replay window + all `h1=` signatures).
   - Added Standard Webhooks base64 `v1,<b64>` support alongside hex in Polar verification.
   - Removed spoofable `x-billing-provider` header check and removed post-verify `event.provider` body override.
   - Fails closed: returns **`503 WEBHOOK_UNCONFIGURED`** when the provider secret is unset and **`401`** on missing, expired, or invalid signatures.
2. **`app/api/billing/checkout/route.ts` (P0 Fixed)**
   - Removed silent zero-card self-upgrades.
   - Returns **`400 PROVIDER_UNSUPPORTED`** for `paddle`/`polar` and **`503 STRIPE_UNCONFIGURED`** when `STRIPE_SECRET_KEY` is unset.
   - Mock upgrades are strictly gated behind `process.env.ALLOW_DEV_MOCK_BILLING === "true" && process.env.NODE_ENV !== "production"`.
   - Allows downgrades back to `Free`.
3. **`app/api/chat/route.ts` (P0 Fixed)**
   - Added strict catalog allowlist validation: rejects any unregistered model ID (`!requestedModelMeta`) with **`400 MODEL_NOT_ALLOWED`**.
   - Blocks Free-tier users from explicitly requesting paid models with **`403 TIER_UPGRADE_REQUIRED`**.
4. **`lib/server-auth.ts` (P0 Fixed)**
   - `getSigningKey()` now throws an explicit error when `NODE_ENV === "production"` and `SESSION_SECRET` is unset/blank (ephemeral fallback retained strictly for non-production dev/test).
5. **`lib/db.ts` (P0 Fixed)**
   - Enabled TLS certificate verification by default (`rejectUnauthorized: !allowInsecureSsl`); `ALLOW_INSECURE_DB_SSL === "true"` is honored only outside production.
6. **`.env.example` (P0 Fixed)**
   - Added blank `SESSION_SECRET=` in alphabetical order. Zero secret values added.
7. **`app/api/generate-app/route.ts` (P1 Created)**
   - New authenticated/origin-guarded Next.js API route wiring real Gemini (`GEMINI_API_KEY` -> `gemini-3.1-flash-lite`) and OpenRouter (`OPENROUTER_API_KEY` -> `qwen/qwen-2.5-72b-instruct:free`) multi-file JSON generation with Zod validation, `validateSandboxFiles` static guardrails, `reserveSpendAndQuotaAtomic` spend-cap gating, `cf-aig-metadata`, and telemetry logging.
   - When neither API key is set, returns explicit `mode: "preset-fallback"`, `isFallback: true`, header `X-Generator-Mode: preset-fallback`, and notice string (never silently fakes LLM output).
8. **`components/modules/AppBuilderSandbox.tsx` (P1 Fixed)**
   - Replaced silent `buildPresetFiles()` in `handleGenerate()` with real `POST /api/generate-app` + `AbortController` + unmount cleanup + `Cancel` button + error banner.
   - Added explicit `generationStatus` banner (`Demo Preset Fallback` amber badge vs `Live LLM (<model>)` emerald badge) and deduplicated the `Demo Preset Fallback:` prefix.
   - Kept built-in Template buttons explicitly tagged as local presets (`useLocalPreset = true`).
   - Raised Console Output `Clear` button to `min-h-[44px] min-w-[44px] sm:min-h-[28px] sm:min-w-0`.
9. **`package.json` (P1 Fixed)**
   - Set `"build": "NODE_ENV=production next build"`.
   - Added `"test": "npx tsx --test lib/workbench.test.ts"`.
10. **`components/modules/LearningLab.tsx` (P1 Fixed)**
    - Raised all 12 measured controls + fallback dismiss button (`1. Rule-Based`, `2. Language Model`, `Clear Lab`, `Dismiss`, temperature range slider, `Strict Grounded`, `Creative`, `Run Unknown-Fact Trap`, `Ask about Tokens`, `Ask about Context Rot`, `Copy JSON`, `getRuleReply()`, `getLLMReply()`) to `min-h-[44px]` on mobile.
11. **`components/modules/ProChatResearch.tsx` (P1 Fixed)**
    - Raised `Copy` (`CodeBlockWithCopy`), `Fork from here`, and expanded mobile Router drawer controls (`cost`/`balanced`/`quality`, `Auto-Route`, model select, custom model input, `Observe Mode`, `Cost Estimator`, `Deep Research`, `Pinned System`, branch buttons, `New Branch`) to `min-h-[44px]` on mobile.
    - Changed inline `<code>` from `break-all` to `break-words` so terms like `localStorage` stop breaking mid-word.
12. **`app/api/archive/route.ts` (Added in Turn 6)**
    - Serves this exact Markdown archive with `Content-Disposition: attachment; filename="FORGEBENCH_CHAT_AND_BUILD_ARCHIVE.md"` and live `X-Content-SHA256` header.

---

## 5. Post-Fix Verification Results (Executed Live)

### 5.1 Build, Typecheck, Lint & Unit Tests
| Command | Exit Code / Result |
|---|---|
| `npx tsc --noEmit` | `0` (zero errors) |
| `npm run lint` (`eslint .`) | `0` (zero errors) |
| `npm test` (`npx tsx --test lib/workbench.test.ts`) | `0` (`18/18` passed, `0` failed) |
| `NODE_ENV=production npm run build` | `0` (`14/14` static pages generated cleanly) |
| `compile_applet` (post-banner-fix) | `Build succeeded - the applet is compiled` |
| `lint_applet` (post-banner-fix) | `Linting completed successfully` |

### 5.2 Live HTTP Security Probes (Post-Restart on `http://localhost:3000`)
| Probe | Expected | Observed Status & Payload |
|---|---|---|
| Unsigned Stripe webhook (`POST /api/billing/webhook`) | Fail closed (`401`/`503`) | **`HTTP 503`** `{"error":"WEBHOOK_UNCONFIGURED","message":"STRIPE_WEBHOOK_SECRET is not configured."}` |
| Spoofed `x-billing-provider: paddle` webhook | Fail closed (`401`/`503`) | **`HTTP 503`** `{"error":"WEBHOOK_UNCONFIGURED","message":"STRIPE_WEBHOOK_SECRET is not configured."}` |
| Free user `POST /api/billing/checkout` (`paddle`, `Builder`) | Fail closed | **`HTTP 400`** `{"error":"PROVIDER_UNSUPPORTED",...}` |
| Free user `POST /api/billing/checkout` (`polar`, `Builder`) | Fail closed | **`HTTP 400`** `{"error":"PROVIDER_UNSUPPORTED",...}` |
| Free user `POST /api/billing/checkout` (`stripe`, `Builder`, key unset) | Fail closed | **`HTTP 503`** `{"error":"STRIPE_UNCONFIGURED",...}` |
| Unregistered model `unlisted/rogue-model` (`POST /api/chat`) | Reject | **`HTTP 400`** `{"error":"MODEL_NOT_ALLOWED",...}` |
| Free user paid model `anthropic/claude-3.7-sonnet` (`POST /api/chat`) | Reject | **`HTTP 403`** `{"error":"TIER_UPGRADE_REQUIRED",...}` |
| App Builder `POST /api/generate-app` (keys unset) | Explicit fallback | **`HTTP 200`**, `x-generator-mode: preset-fallback`, `isFallback: true`, 3 files, explicit notice |

### 5.3 Live Playwright `390×844` Mobile Audit (Post-Fix)
- **Console:** `Errors: 0, Warnings: 0`
- **Horizontal Overflow (`scrollWidth <= clientWidth`):** `0` overflow across every tab and sub-tab.
- **Tap Targets `< 44px`:**
  - `Learning Lab → Architecture`: `0`
  - `Learning Lab → Telemetry`: `0`
  - `Pro Chat (collapsed)`: `0`
  - `Pro Chat (Router open)`: `0`
  - `App Builder`: `0`
  - `Agent Studio → Schema`: `0`
  - `Agent Studio → Local RAG`: `0`
  - `Agent Studio → Eval Runner`: `0`
  - `Agent Studio → LoRA`: `0`
  - `Access & Billing`: `0`

### 5.4 P1–P14 Verification Probe Status (Code/Build Level)
`P1:PASS | P2:PASS | P3:PASS | P4:PASS | P5:PASS | P6:PASS | P7:PASS | P8:PASS | P9:PASS | P10:PASS | P11:PASS | P12:PASS | P13:PASS | P14:PASS`

*(Note: Live external Gemini, OpenRouter, Stripe Checkout/Webhook, and Neon Postgres execution still requires configuring production environment variables in deployment.)*

---

## 6. Architecture & Codebase Inventory

### 6.1 API Routes
| Endpoint | HTTP Methods | Source File |
|---|---|---|
| `/api/archive` | `GET` | `app/api/archive/route.ts` |
| `/api/auth/login` | `POST` | `app/api/auth/login/route.ts` |
| `/api/auth/logout` | `POST` | `app/api/auth/logout/route.ts` |
| `/api/auth/register` | `POST` | `app/api/auth/register/route.ts` |
| `/api/auth/session` | `GET` | `app/api/auth/session/route.ts` |
| `/api/billing/checkout` | `POST` | `app/api/billing/checkout/route.ts` |
| `/api/billing/webhook` | `POST` | `app/api/billing/webhook/route.ts` |
| `/api/chat` | `POST` | `app/api/chat/route.ts` |
| `/api/generate-app` | `POST` | `app/api/generate-app/route.ts` |
| `/api/previews/[id]` | `GET` | `app/api/previews/[id]/route.ts` |
| `/api/previews` | `POST` | `app/api/previews/route.ts` |
| `/api/telemetry` | `GET` | `app/api/telemetry/route.ts` |

### 6.2 Neon Postgres Tables (`lib/db-schema.ts`)
- `users`
- `workspaces`
- `conversations`
- `messages`
- `knowledge_chunks`
- `custom_agents`
- `usage_ledger`
- `webhook_events`
- `sandbox_previews`
- `telemetry_events`

### 6.3 Approved Model Catalog IDs (`lib/models.ts`)
- `gemini-3.1-flash-lite`
- `gemini-4-hydrogen`
- `mistralai/mistral-small-3.1-24b-instruct:free`
- `google/gemma-3-27b-it:free`
- `meta-llama/llama-3.3-70b-instruct:free`
- `qwen/qwen-2.5-72b-instruct:free`
- `deepseek/deepseek-r1:free`
- `anthropic/claude-3.7-sonnet`
- `openai/gpt-4o`

### 6.4 `package.json` Scripts & Dependencies
```json
{
  "name": "ai-studio-applet",
  "version": "0.1.0",
  "scripts": {
    "dev": "next dev",
    "build": "NODE_ENV=production next build",
    "start": "next start",
    "lint": "eslint .",
    "test": "npx tsx --test lib/workbench.test.ts",
    "clean": "next clean"
  },
  "dependencies": {
    "@google/genai": "^3.6.1",
    "@hookform/resolvers": "^5.2.1",
    "@types/pg": "^8.23.1",
    "autoprefixer": "^10.4.21",
    "class-variance-authority": "^0.7.1",
    "clsx": "^2.1.1",
    "jszip": "^3.10.2",
    "lucide-react": "^0.553.0",
    "motion": "^12.23.24",
    "next": "^15.4.9",
    "pg": "^8.23.1",
    "postcss": "^8.5.6",
    "react": "^19.2.1",
    "react-dom": "^19.2.1",
    "react-markdown": "^10.1.0",
    "tailwind-merge": "^3.3.1",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "4.1.11",
    "@tailwindcss/typography": "^0.5.19",
    "@types/node": "^20",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "eslint": "9.39.1",
    "eslint-config-next": "16.0.8",
    "firebase-tools": "^15.0.0",
    "tailwindcss": "4.1.11",
    "tw-animate-css": "^1.4.0",
    "typescript": "5.9.3"
  }
}
```

### 6.5 `.env.example` (Variable Names Only — Zero Secret Values)
```env
APP_URL=
DATABASE_URL=
GEMINI_API_KEY=
OPENROUTER_API_KEY=
PADDLE_WEBHOOK_SECRET=
POLAR_WEBHOOK_SECRET=
SESSION_SECRET=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

### 6.6 `.gitignore`
```gitignore
node_modules/
.next/
coverage/
.DS_Store
*.log
.env*
!.env.example
```

### 6.7 `metadata.json`
```json
{
  "name": "ForgeBench",
  "description": "Open-weight AI Workbench for transparent context engineering, grounded research, app sandboxing, and agent sculpting.",
  "requestFramePermissions": [],
  "majorCapabilities": [
    "MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API"
  ]
}
```

---

## 7. Complete File-by-File SHA-256 Checksum Manifest

Every config and source file currently in the workspace (sorted lexicographically):

| File Path | Lines | Bytes | SHA-256 |
|---|---:|---:|---|
| `.env.example` | 9 | 161 | `cb059e489436d0b0d0a3d8ab7f5f0312e3b953c7e5adb17244d0e0874c5d7cac` |
| `.eslintrc.json` | 4 | 24 | `a66f8ca4ad166f1999822967959ede701f895533cee9bff92b4edc92a47e8a25` |
| `.gitignore` | 8 | 67 | `d3b60dc325939dcbc5e350e074ed78102ae93efb1a519e461e24c31920da7246` |
| `app/api/archive/route.ts` | 37 | 1210 | `bc91d50756057b202e451fa45732fb9751b802ad4699c400149525964968cc0a` |
| `app/api/auth/login/route.ts` | 50 | 1433 | `590fb9b5f7325f2ed7197e9fc48004011405b9573f6388ceb0214500ee8551f1` |
| `app/api/auth/logout/route.ts` | 12 | 423 | `8a5f154aa327b0f23e285ae9cbfc2235fb8745a6e96f3da642135f8401ec0976` |
| `app/api/auth/register/route.ts` | 61 | 1702 | `73f42ee122b4fa8e9c95224fa9019fe3a67f7838a6e72cd476b2a21c1358699f` |
| `app/api/auth/session/route.ts` | 18 | 723 | `547fc32083bd2c63043d4a80cbcb68d3e0008cdaf5f12b17e30a19770654712a` |
| `app/api/billing/checkout/route.ts` | 185 | 5955 | `acdeaec509b27b74816e578f8775fa13598c96e6b60a4788ddfb32eefbe0eea5` |
| `app/api/billing/webhook/route.ts` | 237 | 7706 | `0eb6184f21de8e9db1038aca14119343fb8373eafad30dfbc6dedfcd3f17f459` |
| `app/api/chat/route.ts` | 699 | 25357 | `47b25d131de4b73063ee16e40e19eb34c0178432611059f1a6d9a454722ed11a` |
| `app/api/generate-app/route.ts` | 399 | 13699 | `9a182568f3db91a5e2ee096b4c8b48f2706d9512a7db481e4bac691785dd8aaf` |
| `app/api/previews/[id]/route.ts` | 15 | 439 | `9d8f0309d91032bfff3ba68f8b6b325b8008e13f236528c59e683ddbf6418717` |
| `app/api/previews/route.ts` | 70 | 2118 | `451b408790e673af5b16fdd5c906c0aca40a0af95d6311a43826507159bd78fb` |
| `app/api/telemetry/route.ts` | 8 | 209 | `c46485a22fa9993f0559c17e62f528f67113a46390695ef147f7e22247995220` |
| `app/globals.css` | 20 | 349 | `bbb0c00c51a5dc583fc0f9358115be251a2bba64473d6c1236d205eb3ce2d93f` |
| `app/layout.tsx` | 57 | 1780 | `9e02d47eb8364a35650c48ac7621d8897975d9031e992c84efa08e7bd035fbf8` |
| `app/page.tsx` | 6 | 121 | `0ce8fd679f7f792957eee478b0cb89dedb9e5e09b2a6af4182f8cb640eebf237` |
| `app/preview/[id]/page.tsx` | 75 | 2942 | `90605c19254f84a301c5fd79dff91166a859132c019822edc0ce39c9432dcefd` |
| `components/ContextInspectorDrawer.tsx` | 296 | 13907 | `43fdd7c01548c983ca4e432914fb38af4c36332475cb85cb9dcb7fc0c5135919` |
| `components/Sidebar.tsx` | 228 | 8739 | `11fa741a2d4724ca8c320e4cf7f9a81f092e9e5c8f937f242522629b1629ee6f` |
| `components/TopWorkspaceBar.tsx` | 137 | 6072 | `fd7df903a781bd4f48854c853cb0dcb70758f41e3b8676cb9d406e42b279e762` |
| `components/WorkbenchApp.tsx` | 420 | 15460 | `7f71ec5a4e130ae7ce42ddf36580a5647f37960efa944c276154aea04821171e` |
| `components/WorkspaceSwitcherModal.tsx` | 164 | 6292 | `0f0918405534013be869161f3ea01bb1ba0d31274843cea0f7a7f8cc9377e0f3` |
| `components/modules/AgentStudio.tsx` | 1065 | 45025 | `b47536f8c60fb2ded875306c82637f3ad65e4a2a1bbd84480f6218d0ea30860f` |
| `components/modules/AppBuilderSandbox.tsx` | 710 | 27346 | `9abf5e83104b3b37f8d13c6538aed27d5eb43601339e49baed1bc95b0d2c3fcd` |
| `components/modules/AuthBillingSecurity.tsx` | 581 | 25717 | `56ea918e9ee33f96c369a0120e8f76d633474b1ea0a2d8ec589c727ede9826c3` |
| `components/modules/LearningLab.tsx` | 959 | 44318 | `7c1dae0dbb6bb16d3de8987d25917fb77068f45ab74493c7d768bd3dee497520` |
| `components/modules/ProChatResearch.tsx` | 1174 | 48424 | `cc79d6664482d723e6964367dbb6faf09529f3c5a099e86f03f412801661505a` |
| `eslint.config.mjs` | 12 | 314 | `81f2f39167e00dc07cc0016759bd12c3583fe25d4342248c59ac9c6ac0fe2e11` |
| `hooks/use-mobile.ts` | 22 | 523 | `f5fab153097df6b8134e4de0bc687700c31b109e86a21da6dd76f9f9b54944d9` |
| `lib/agent-schema.ts` | 188 | 5602 | `86b774f5157c0fcf889686b50418d9575d10c239fb01d755be0cc87212813d87` |
| `lib/db-schema.ts` | 225 | 8863 | `f1732c22a77764ebb60a50ec20cb90a934b09e5275eb337ff892b09b6f13f9c0` |
| `lib/db.ts` | 616 | 20036 | `6b34774e881e4e491f302aeae27186c91f0a7b1fd27200bce929f43a9f6284b6` |
| `lib/models.ts` | 224 | 6126 | `4ce20a8bc94662dba8fdade1d59fdb667ffdfe7a79b36b0deb4904336b0a756f` |
| `lib/rag.ts` | 646 | 19882 | `6521075e6bf062125a96cc0c2f780c2b8232fefc280954eaf3782f28607919cc` |
| `lib/router.ts` | 395 | 13524 | `274306950c0166fde0abe57a8c2ab9f2499135673298d4ad5928a80856bbadbe` |
| `lib/sandbox.ts` | 59 | 2532 | `61021f6cc0b32542c1466ff36eb8e9fb1a7b123829a859c6445e615fb7165db0` |
| `lib/seed-data.ts` | 409 | 13944 | `097c119a10b590941e9fb1e15b35415ea8d57d185416aeaba77fa05a938e202e` |
| `lib/server-auth.ts` | 175 | 5558 | `2b19de7b34120b144babedce0673c9f8a4415019f2e307b4db17d87a4958d5c9` |
| `lib/tokenizer.ts` | 250 | 8508 | `a32e80803139e7bf45e410d2c587d12b894b951cc87f7527048bd2278d659a06` |
| `lib/types.ts` | 325 | 7165 | `d83ab57079d099a4bd50c5cc6f1bdeccf9f849839777ea4fb9f8320566e1dd55` |
| `lib/utils.ts` | 7 | 166 | `7c8c3dfc0cdd370d44932828eb067ef771c8fe7996693221d5d4b90af6d54f2d` |
| `lib/workbench.test.ts` | 462 | 16868 | `b3eb066233b78bbd9ec212a763d0ec9f279f7f5afb4b1f25653250e2b27afd74` |
| `metadata.json` | 7 | 266 | `791a7103664a154c3a5d05112b6b96da3ddd0f233cc4578123726f90f836ff8f` |
| `next.config.ts` | 37 | 870 | `f850c0166355ee9c296bdf04a6c0f2a598b70550e0d62ff3c8f758a17a325e85` |
| `package.json` | 46 | 1171 | `33d3e79981c9133e1e4c5e15b4d5d38b2131e8edab746ac17531881234daa2b8` |
| `postcss.config.mjs` | 10 | 168 | `37036f1d557b163b84bcd0d8af54069578cd97f9dd8686a1da79e78537267129` |
| `tsconfig.json` | 30 | 658 | `68015f80f40f7f7523e2575b8ddac5f410455a3a9148da9a037df33ed7193c8d` |

---

*End of ForgeBench Complete Archive.*
