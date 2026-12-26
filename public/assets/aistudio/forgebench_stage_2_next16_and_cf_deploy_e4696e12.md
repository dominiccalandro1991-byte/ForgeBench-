# ForgeBench — Stage 2: Next.js 16 Upgrade & Cloudflare Workers Paid Deploy Gate

> **Stage Scope Lock:** This is **Stage 2 of 3**. Start **ONLY** after Stage 1 is green and pushed to `main`. Upgrade `next@15.5.29` → **`16.x`**, pass **`EXIT_OPENNEXT=0`**, verify live Workers preview + Neon + `390×844` WebKit/Chromium probes, then cut over live Cloudflare Workers Paid (`$5/mo`) + Stripe Live. **MUST NOT** add new moat features yet (Stage 3). Zero secret values — env **KEY NAMES** only.

- **Repo:** `dominiccalandro1991-byte/ForgeBench-` (Public, branch `main`)
- **Platform Targets:** Cloudflare Workers Paid (`$5/mo`: `10M` req/mo, `30M` CPU ms/mo, `30s` default / `5 min` max CPU, `128 MB` RAM, `64 MiB` Worker size, `6` concurrent outgoing connections/req, `10,000` subrequests/req) + **Neon Postgres (`DATABASE_URL`)** + **Stripe Billing (`2.9% + $0.30 + 0.7%`)**
- **Adapter Decision:** Keep **`@opennextjs/cloudflare` (`>= 1.20.3`)** as primary. Cloudflare's `vinext` is beta — run `npx vinext check` strictly as a read-only diagnostic only.

---

## 1. Next.js `15.5.29` → `16.x` Upgrade & Peer-Dependency Audit (`LockGraph`)
1. Upgrade `next` to latest `16.x`, align `eslint-config-next@16.x`, verify `react@19.2.x` / `react-dom@19.2.x`, `@opennextjs/cloudflare@>=1.20.3`, `wrangler@latest`, `zod@4.x`, and `@neondatabase/serverless`.
2. Remove unused `pg` / `@types/pg` if zero imports remain after the Neon migration.
3. Run `npm ci --dry-run` (or `bun install --frozen-lockfile`) — zero `ERESOLVE` peer conflicts allowed.
4. Run `npm audit --omit=dev` (or `bun audit --prod`) — verify whether the prior `2 high, 2 moderate` transitive `postcss` advisories are resolved; document exact remaining advisories if any.
5. **Next.js 16 Breaking-Change Audit:** Inspect every `app/**/page.tsx`, `app/**/layout.tsx`, and `app/api/**/route.ts` (including `app/preview/[id]/page.tsx`) to ensure ALL dynamic APIs are awaited: `await params`, `await searchParams`, `await cookies()`, `await headers()`, `await draftMode()`. Check `middleware.ts` → `proxy.ts` rules against OpenNext `1.20.3+`.
6. Verify `next.config.ts` keeps `output: 'standalone'`.
7. Verify `wrangler.jsonc` has `main: ".open-next/worker.js"`, `compatibility_flags: ["nodejs_compat"]`, `compatibility_date >= "2026-12-26"`, `assets.binding: "ASSETS"`, explicit `limits.cpu_ms`, `observability.enabled: true`, and zero plaintext secrets in `vars`.

---

## 2. Mandatory 5-Command Build Gate (Run in Exact Order)
```bash
npx tsc --noEmit; echo "EXIT_TSC=$?"
npm run lint; echo "EXIT_LINT=$?"
npm test; echo "EXIT_TEST=$?"
NODE_ENV=production npm run build; echo "EXIT_BUILD=$?"
npx @opennextjs/cloudflare build; echo "EXIT_OPENNEXT=$?"
```
- **Pass Criteria:** ALL 5 exit codes **MUST** equal `0`.
- Measure uncompressed `.open-next/worker.js` size: **MUST** be `<= 64 MiB` (target `< 15 MiB` for `< 1s` Worker startup).

---

## 3. Workers Preview Verification (`npx @opennextjs/cloudflare preview`)
Run against the local Workers runtime (`http://localhost:8787`):
- **Security & Cap Spot-Check:** Re-run `P-SEC-01`, `P-SEC-03` (`413`), `P-SEC-04` (`401`), `P-SEC-08` (`400`), `P-SEC-09` (`403`), `P-SEC-10` (`401`), `P-SEC-11` (`200`), `P-SEC-12` (`200` + `X-Content-SHA256`), and `P-CAP-02` (`no-store, private` + `Vary: Cookie`).
- **Workers CPU Check (`lib/server-auth.ts`):** Trigger login + register under Workers preview; confirm zero CPU limit timeouts (`scryptSync`). If `> 100 ms` CPU spike, migrate new hashes to Web Crypto `PBKDF2` with transparent upgrade on login.
- **Guest Rate Limit Binding:** Move `globalThis.__forgeBenchGuestUsage` to Cloudflare Rate Limiting binding / KV / Durable Object (so bots cannot bypass per-isolate limits).
- **`P-MOB-01` — Mobile `390×844` QA (WebKit + Chromium):** Check ALL tabs and sub-tabs (`Pro Chat` collapsed & Router open, `App Builder`, `Agent Studio` ×4, `Learning Lab` ×2, `Access & Billing`). Assert: `0` console errors, `0` page errors, `0` horizontal overflow (`scrollWidth <= clientWidth`), `0` interactive controls `< 44px`.
- **`P-HYD-01` — `HydrateProof` 6-Cell Hydration Matrix:** Test `UTC` (Chromium light `1280×720`), `Pacific/Honolulu` (`UTC-10`, dark `390×844`), `Pacific/Kiritimati` (`UTC+14`, `de-DE`), `UTC` + `ja-JP` **WebKit** (`U+202F` narrow no-break space check), pre-hydration DOM extension mutator (`data-lt-installed`, translate wrap), and midnight clock-skew (`23:59:59.500Z` → `+2s`). Assert `0` React `#418`/`#423`/`#425` mismatches.
- **`P-DB-01` — Neon Fresh-Branch Migration:** Apply schema migrations on a fresh Neon branch (`DATABASE_URL`), re-run to confirm idempotency, and run `EXPLAIN (FORMAT JSON)` on hot `usage_ledger` and `webhook_events` queries (`ScaleStats` index check).

---

## 4. Production Cutover Checklist (Key Names Only — Zero Secret Values)
1. **Cloudflare Worker Secrets (`wrangler secret put <KEY>`):**
   - Required: `APP_URL`, `DATABASE_URL`, `SESSION_SECRET`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`
   - Optional: `PADDLE_WEBHOOK_SECRET`, `POLAR_WEBHOOK_SECRET`
   - **NEVER SET:** `ALLOW_DEV_MOCK_BILLING`, `ALLOW_INSECURE_DB_SSL`
2. **Stripe Webhook Endpoint:** Register `https://<prod-domain>/api/billing/webhook` for:
   - `checkout.session.completed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `invoice.payment_failed`
3. **Decoupled Cutover:** Deploy & smoke-test with Stripe **Test Mode** first (`Pro $24` checkout + downgrade cancel + duplicate webhook). Only flip to Stripe **Live Mode** after all checks pass.

---

## 5. Numeric Kill-Criteria (ABORT Deploy Immediately If Any Triggers)
- Any `EXIT_*` (`TSC`, `LINT`, `TEST`, `BUILD`, `OPENNEXT`) `!= 0`.
- Uncompressed `.open-next/worker.js` `> 64 MiB` or cold-start `> 1,000 ms`.
- Any unsigned/replayed webhook returns `2xx` or any Free user hits a paid model without BYOK.
- `P-MOB-01` or `P-HYD-01` shows `> 0` console errors, overflow px, `< 44px` controls, or React `#418`/`#423`/`#425`.
- Live heavy-cap margin drops below `65%` (`Pro $6.00` target `68.8%`; `Builder $22.00` target `66.6%`).

---

## 6. Required Stage-2 Output & Commit Gate
Return: (1) `GO / NO-GO` verdict, (2) all 5 exact `EXIT_*` codes + `.open-next/worker.js` size, (3) `npm audit` delta, (4) Workers preview probe results + `P-MOB-01` / `P-HYD-01` / `P-DB-01`, (5) live deployment URL & env key-name boolean confirmation (`SET` / `UNSET` only).
**Suggested Commit Message:** `feat: upgrade next 16 and verify cloudflare workers opennext deploy`
