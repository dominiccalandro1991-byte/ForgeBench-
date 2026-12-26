# ForgeBench — Stage 1: Full 51-File Audit & Critical Security/Billing Fixes (Stay on Next.js 15)

> **Stage Scope Lock:** This is **Stage 1 of 3**. Audit all 51 files and fix ONLY critical security, billing, DB, auth, and margin bugs while staying on **`next@15.5.29`**. **MUST NOT** upgrade Next.js to `16.x` (Stage 2) and **MUST NOT** add new moat features (Stage 3). Zero secret values — env **KEY NAMES** only.

- **Repo:** `dominiccalandro1991-byte/ForgeBench-` (Public, branch `main`)
- **Prior 49-File Manifest SHA-256:** `55ae8919221694e67ac969a2ce63294f0326bdbb87abd9ac7e365c19d3cb27d1`
- **Master Reference:** `FORGEBENCH_100_OF_100_AUDIT_STRESS_TEST_PROMPT.md` (SHA-256 `e816f8ff9b18d09896064130546dec7b748dab5406d4988a26e58eb5557d3d30`)

---

## 0. RFC 2119 Execution Rules
- **MUST** verify every claim against live command output, HTTP status/headers/body, or full file reads. **MUST NOT** fake a `PASS` from UI presence or prior chat history.
- **MUST** use exact status labels: `PASS`, `FAIL`, `BLOCKED`, `MOCKED`, or `NOT VERIFIED`.
- **MUST NOT** print, hardcode, or commit any secret value. Only print `SET` / `UNSET` for key names.
- **MUST** make minimal, surgical diffs only — zero drive-by refactors.

---

## 1. Environment Variable Key-Name Check (Boolean Only)
```bash
for k in APP_URL DATABASE_URL SESSION_SECRET GEMINI_API_KEY OPENROUTER_API_KEY STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET PADDLE_WEBHOOK_SECRET POLAR_WEBHOOK_SECRET ALLOW_DEV_MOCK_BILLING ALLOW_INSECURE_DB_SSL; do
  if [ -n "${!k:-}" ]; then echo "$k=SET"; else echo "$k=UNSET"; fi
done
```
- **Hard Fail:** If `NODE_ENV=production` and either `ALLOW_DEV_MOCK_BILLING` or `ALLOW_INSECURE_DB_SSL` is `SET`.

---

## 2. The 7 Mandatory Stage-1 Fixes (Fix & Verify Before Stage 2)
1. **Stripe Downgrade-to-Free Cancellation (`app/api/billing/checkout/route.ts`):** When an active paid subscriber downgrades to `Free`, **MUST** call Stripe API (`subscriptions.cancel` or `cancel_at_period_end: true`) *before* downgrading the DB tier so no orphaned recurring charge continues.
2. **Polar Webhook `300s` Replay Window (`app/api/billing/webhook/route.ts`):** Enforce `300s` timestamp replay tolerance on Polar webhooks (matching Stripe & Paddle). Keep `256 KB` streaming body cap (`413`) before HMAC check and `releaseWebhookEventId` rollback on DB error.
3. **Disable Silent `serverStore` Fallback in Production (`lib/db-schema.ts` / `lib/db.ts`):** When `NODE_ENV === "production"` and `DATABASE_URL` is unset, fail closed explicitly instead of silently writing to isolate-local `globalThis.serverStore`.
4. **Isolate-Local Guest Rate Limit Audit (`app/api/chat/route.ts`):** Flag `globalThis.__forgeBenchGuestUsage` as per-isolate only; document/prepare clean adapter interface for Cloudflare Rate Limiting binding / KV / Durable Object in Stage 2.
5. **Post-Stream Actual-Cost Reconciliation (`app/api/chat/route.ts` & `app/api/generate-app/route.ts`):** Reconcile actual billed `usage.prompt_tokens` / `completion_tokens` against the pre-call spend reservation (`>= $0.005` floor on `/api/generate-app`) so under-estimated streaming responses cannot bleed margin.
6. **`crypto.scryptSync` CPU Audit (`lib/server-auth.ts`):** Measure local execution ms per login/register hash and verify whether a Web Crypto `PBKDF2` migration (with transparent upgrade on login) is needed before Workers deployment.
7. **Secret & Bundle Scan:** Scan `app/`, `components/`, `lib/`, and `.next/static` for `AIza`, `sk_live_`, `sk_test_`, `sk-or-`, `whsec_`, `postgres://`, `postgresql://`. Zero secret matches allowed.

---

## 3. Complete 51-File Audit Checklist (Zero Skips)
Inspect EVERY file below and report `PASS` / `FAIL` / `BLOCKED` / `MOCKED` + line number for any finding:

- **Config (11):** `.env.example`, `.eslintrc.json`, `.gitignore`, `eslint.config.mjs`, `metadata.json`, `next.config.ts`, `package.json`, `postcss.config.mjs`, `tsconfig.json`, `open-next.config.ts`, `wrangler.jsonc`
- **API Routes (12):** `app/api/archive/route.ts`, `app/api/auth/login/route.ts`, `app/api/auth/logout/route.ts`, `app/api/auth/register/route.ts`, `app/api/auth/session/route.ts`, `app/api/billing/checkout/route.ts`, `app/api/billing/webhook/route.ts`, `app/api/chat/route.ts`, `app/api/generate-app/route.ts`, `app/api/previews/[id]/route.ts`, `app/api/previews/route.ts`, `app/api/telemetry/route.ts`
  - Key checks: `app/api/archive/route.ts` has zero `node:fs`/`node:path`/`node:crypto`; `auth/register` normalizes email with `trim().toLowerCase().normalize('NFC')`; `auth/session` & `telemetry` send `Cache-Control: no-store, private` + `Vary: Cookie`; `chat` rejects unregistered models (`400`) & Free paid overrides (`403`); `generate-app` returns `401` unauth; `previews` validates payload & origin.
- **App Shell & Hooks (6):** `app/globals.css`, `app/layout.tsx`, `app/page.tsx`, `app/preview/[id]/page.tsx` (`<iframe sandbox="allow-scripts">` only), `hooks/use-mobile.ts` (SSR-safe), `lib/utils.ts`
- **Core Libs & Tests (11):** `lib/agent-schema.ts`, `lib/db-schema.ts` (10 tables, caps `$0.10 / $6.00 / $22.00`, `100_000` free tok), `lib/db.ts` (`@neondatabase/serverless`, TLS verified, atomic spend reservation SQL), `lib/models.ts` (9 approved IDs, `gemini-4-hydrogen` `isFree: false`), `lib/rag.ts`, `lib/router.ts` (`1.055×` fee, `cf-aig-metadata` `<= 10` keys / `<= 12 KB`), `lib/sandbox.ts`, `lib/seed-data.ts`, `lib/server-auth.ts`, `lib/tokenizer.ts`, `lib/types.ts`, `lib/workbench.test.ts` (expand past `22/22` to cover Stripe downgrade cancel, Polar `300s` replay, post-stream reconciliation, concurrent cap race)
- **UI Components (10):** `components/ContextInspectorDrawer.tsx`, `components/Sidebar.tsx`, `components/TopWorkspaceBar.tsx`, `components/WorkbenchApp.tsx`, `components/WorkspaceSwitcherModal.tsx`, `components/modules/AgentStudio.tsx`, `components/modules/AppBuilderSandbox.tsx`, `components/modules/AuthBillingSecurity.tsx`, `components/modules/LearningLab.tsx`, `components/modules/ProChatResearch.tsx` (`break-words` on inline `<code>`, zero `< 44px` controls, explicit `Demo Preset Fallback` / `isSyntheticDemo` badges)

---

## 4. Stage-1 Build Gate & Local Probes (MUST Pass Before Pushing to `main`)
```bash
npx tsc --noEmit; echo "EXIT_TSC=$?"
npm run lint; echo "EXIT_LINT=$?"
npm test; echo "EXIT_TEST=$?"
NODE_ENV=production npm run build; echo "EXIT_BUILD=$?"
```
Run against `http://localhost:3000`:
- `P-SEC-01`: Unsigned `POST /api/billing/webhook` → `503` or `401` (NEVER `200`).
- `P-SEC-02`: Spoofed `x-billing-provider: paddle` webhook → `503` or `401`.
- `P-SEC-03`: `260 KB` webhook body → **`413`** before HMAC.
- `P-SEC-04`: Stripe / Paddle / Polar timestamp `301s` old → **`401`**.
- `P-SEC-05`: `POST /api/billing/checkout` `paddle` or `polar` → **`400 PROVIDER_UNSUPPORTED`**.
- `P-SEC-06`: `POST /api/billing/checkout` `stripe` `Builder` (key unset) → **`503 STRIPE_UNCONFIGURED`**.
- `P-SEC-07`: Downgrade active Pro → `Free` calls Stripe cancel API *before* DB downgrade.
- `P-SEC-08`: `POST /api/chat` `model: "unlisted/rogue-model"` → **`400 MODEL_NOT_ALLOWED`**.
- `P-SEC-09`: Free user `gemini-4-hydrogen` / `claude` → **`403 TIER_UPGRADE_REQUIRED`**.
- `P-SEC-10`: Unauth `POST /api/generate-app` → **`401 AUTH_REQUIRED`**.
- `P-SEC-11`: `observeOnly: true`, `gemini-3.1-flash-lite` → **`200`**, `x-estimated-cost-usd`, `$0.00` billed.
- `P-SEC-12`: `GET /api/archive` → **`200`**, `Content-Disposition: attachment`, exact `X-Content-SHA256`.
- `P-CAP-01`: 10 concurrent Free chat calls at `$0.095` used → total reserved `<= $0.100001`; excess `402`.
- `P-CAP-02`: Two-cookie `GET /api/auth/session` → zero bleed, `no-store, private`.
- `P-CAP-03`: 5× parallel duplicate Stripe `event_id` → processed exactly once (`deduplicated: true`).

---

## 5. Required Stage-1 Output & Commit Gate
Return: (1) `PASS / BLOCKED` verdict + blocker count, (2) 4 exact `EXIT_*` codes, (3) 51-file ledger, (4) `P-SEC-01`..`P-CAP-03` HTTP status table, (5) env key-name boolean table, (6) minimal diffs applied.
**Suggested Commit Message (after all green):** `fix: complete 51-file audit, polar 300s replay, stripe downgrade cancel, and cost reconciliation`
