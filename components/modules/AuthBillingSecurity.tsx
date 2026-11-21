'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  CreditCard,
  Database,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { POSTGRES_SCHEMA_SQL, TIER_QUOTAS } from '@/lib/db-schema';
import { BillingProvider, ProxyMode, UserAccount, UserTier, Workspace } from '@/lib/types';

interface AuthBillingSecurityProps {
  currentUser: UserAccount | null;
  sessionToken: string | null;
  proxyMode: ProxyMode;
  byokKey: string;
  activeWorkspace: Workspace;
  onAuthSuccess: (user: UserAccount, token: string) => void;
  onSignOut: () => void;
  onChangeProxyMode: (mode: ProxyMode) => void;
  onChangeByokKey: (key: string) => void;
  onUpdateUser: (user: UserAccount) => void;
}

const PRICING_TIERS: Array<{
  tier: UserTier;
  audience: string;
  price: string;
  quotaLabel: string;
  models: string;
  workspaces: string;
}> = [
  {
    tier: 'Free',
    audience: 'For individual learners & open-weight explorers',
    price: '$0 / mo',
    quotaLabel: '150,000 tokens / mo',
    models: 'All OpenRouter :free open-weight models',
    workspaces: 'Up to 5 isolated workspaces',
  },
  {
    tier: 'Pro',
    audience: 'For active developers & grounded researchers',
    price: '$24 / mo',
    quotaLabel: '2,500,000 tokens / mo',
    models: 'Free open-weight + frontier paid models',
    workspaces: 'Unlimited workspaces & RAG chunks',
  },
  {
    tier: 'Builder',
    audience: 'For teams shipping custom agents & LoRA exports',
    price: '$79 / mo',
    quotaLabel: '10,000,000 tokens / mo',
    models: 'Priority Pareto routing + batch eval pipelines',
    workspaces: 'Team RBAC + Stripe/Paddle/Polar metering',
  },
];

export default function AuthBillingSecurity({
  currentUser,
  sessionToken,
  proxyMode,
  byokKey,
  activeWorkspace,
  onAuthSuccess,
  onSignOut,
  onChangeProxyMode,
  onChangeByokKey,
  onUpdateUser,
}: AuthBillingSecurityProps) {
  const [authTab, setAuthTab] = useState<'register' | 'login'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [billingProvider, setBillingProvider] = useState<BillingProvider>('stripe');
  const [billingMessage, setBillingMessage] = useState<string | null>(null);
  const [billingBusyTier, setBillingBusyTier] = useState<UserTier | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);

    const endpoint = authTab === 'register' ? '/api/auth/register' : '/api/auth/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          authTab === 'register' ? { name, email, password } : { email, password }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Authentication failed.');
        return;
      }
      onAuthSuccess(data.user, data.token);
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Network error.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCheckout = async (targetTier: UserTier) => {
    setBillingMessage(null);
    if (!sessionToken) {
      setBillingMessage('Sign up or log in above first to activate a subscription tier.');
      return;
    }

    setBillingBusyTier(targetTier);
    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ targetTier, provider: billingProvider }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBillingMessage(data.error || 'Checkout failed.');
        return;
      }
      if (data.user) {
        onUpdateUser(data.user);
      }
      setBillingMessage(
        data.checkoutUrl
          ? `Stripe Test Checkout session created: ${data.checkoutUrl}`
          : data.message || `Updated plan to ${targetTier}.`
      );
    } catch (err) {
      setBillingMessage(err instanceof Error ? err.message : 'Checkout request failed.');
    } finally {
      setBillingBusyTier(null);
    }
  };

  const rawUsed = currentUser ? currentUser.tokensUsedThisCycle : activeWorkspace.tokensUsed;
  const rawQuota = currentUser ? currentUser.monthlyTokenQuota : TIER_QUOTAS.Free;
  const tokensUsed = Number.isFinite(rawUsed) ? Math.max(0, rawUsed) : 0;
  const quotaMax = Number.isFinite(rawQuota) && rawQuota > 0 ? rawQuota : TIER_QUOTAS.Free;
  const usagePct = Math.min(100, Math.max(0, Math.round((tokensUsed / quotaMax) * 1000) / 10));

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-4 lg:p-6 pb-16 sm:pb-6 space-y-6">
      {/* Row 1: Auth + API Key Safety */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Authentication & Role Profile */}
        <section className="xl:col-span-6 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-indigo-500" />
              <h2 className="text-sm font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
                Authentication & Role Access
              </h2>
            </div>
            {currentUser && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-500"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            )}
          </div>

          {currentUser ? (
            <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-semibold">{currentUser.name}</div>
                  <div className="text-slate-500 dark:text-slate-400">{currentUser.email}</div>
                </div>
                <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                  Role: {currentUser.role}
                </span>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                Session verified via server-signed Bearer token held strictly in memory (never stored
                in localStorage).
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center gap-1 p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 w-fit">
                <button
                  type="button"
                  onClick={() => setAuthTab('register')}
                  className={`px-3 py-1 text-xs font-medium rounded ${
                    authTab === 'register'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('login')}
                  className={`px-3 py-1 text-xs font-medium rounded ${
                    authTab === 'login'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  Log In
                </button>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3">
                {authTab === 'register' && (
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-medium mb-1">
                      Full Name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ada Lovelace"
                      className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>
                )}
                <div>
                  <label htmlFor="auth-email" className="block text-xs font-medium mb-1">
                    Work Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="builder@company.dev"
                    className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="auth-password" className="block text-xs font-medium mb-1">
                    Password (min 6 chars, scrypt-hashed on server)
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                {authError && <p className="text-xs text-rose-500">{authError}</p>}
                <button
                  type="submit"
                  disabled={authBusy}
                  className="rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-2 text-xs font-medium"
                >
                  {authBusy
                    ? 'Verifying...'
                    : authTab === 'register'
                    ? 'Create Account'
                    : 'Sign In'}
                </button>
              </form>
            </div>
          )}
        </section>

        {/* API Key & Secret Safety Pattern */}
        <section className="xl:col-span-6 min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-500" />
            <h2 className="text-sm font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
              API Key & Secret Isolation
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onChangeProxyMode('backend-proxy')}
              className={`rounded-md border p-3 text-left text-xs transition-colors ${
                proxyMode === 'backend-proxy'
                  ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-950'
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                <span>Backend Proxy Mode</span>
              </div>
              <p className="text-slate-500 dark:text-slate-400 mt-1">
                Frontend calls /api/chat; OPENROUTER_API_KEY stays strictly in server process.env.
              </p>
            </button>

            <button
              type="button"
              onClick={() => onChangeProxyMode('byok-memory')}
              className={`rounded-md border p-3 text-left text-xs transition-colors ${
                proxyMode === 'byok-memory'
                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30'
                  : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-950'
              }`}
            >
              <div className="font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                <span>Session-Memory BYOK</span>
              </div>
              <p className="text-slate-500 dark:text-slate-400 mt-1">
                Personal OpenRouter key held only in React memory; cleared automatically on refresh.
              </p>
            </button>
          </div>

          {proxyMode === 'byok-memory' && (
            <div className="rounded-md border border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-3 space-y-2">
              <div className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Security Notice: Never paste production team keys into browser forms. This input
                  stays in ephemeral React state memory and is never persisted to disk or localStorage.
                </span>
              </div>
              <input
                type="password"
                value={byokKey}
                onChange={(e) => onChangeByokKey(e.target.value)}
                placeholder="sk-or-v1-... (session memory only)"
                aria-label="Session-only OpenRouter BYOK key"
                className="w-full rounded border border-amber-500/40 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
              />
            </div>
          )}

          {/* Live Usage Meter */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">Monthly Token & Credit Meter</span>
              <span className="font-mono tabular-nums">
                {tokensUsed.toLocaleString()} / {quotaMax.toLocaleString()} ({usagePct}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-indigo-600 transition-all duration-200"
                style={{ width: `${usagePct}%` }}
              />
            </div>
          </div>
        </section>
      </div>

      {/* Row 2: Pricing & Plan Comparison */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <CreditCard className="w-4 h-4 text-indigo-500 shrink-0" />
            <h2 className="text-sm font-semibold" style={{ fontFamily: 'var(--font-display)' }}>
              Plans & Usage Quotas (Stripe Test Mode · Paddle & Polar Ready)
            </h2>
          </div>

          <div
            role="group"
            aria-label="Billing Provider"
            className="flex flex-wrap items-center gap-1 p-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-950 text-xs"
          >
            {(
              [
                { id: 'stripe', label: 'Stripe Test Mode (Free)' },
                { id: 'paddle', label: 'Paddle Webhook' },
                { id: 'polar', label: 'Polar Webhook' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBillingProvider(opt.id)}
                className={`px-2.5 py-1 rounded font-medium transition-colors whitespace-nowrap ${
                  billingProvider === opt.id
                    ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong className="font-semibold text-slate-800 dark:text-slate-100">
              Stripe Test Mode:
            </strong>{' '}
            Free to test without a live card (<code className="font-mono">sk_test_...</code> or zero-key sandbox). Webhook route{' '}
            <code className="font-mono">/api/billing/webhook</code> verifies{' '}
            <code className="font-mono">stripe-signature</code>,{' '}
            <code className="font-mono">paddle-signature</code>, and{' '}
            <code className="font-mono">webhook-signature</code> (Polar).
          </span>
          {billingMessage && (
            <span className="text-xs text-indigo-600 dark:text-indigo-400 font-medium break-words">
              {billingMessage}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {PRICING_TIERS.map((plan) => {
            const isCurrent = (currentUser?.role || 'Free') === plan.tier;
            return (
              <div
                key={plan.tier}
                className={`rounded-md border p-4 flex flex-col justify-between gap-4 ${
                  isCurrent
                    ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <h3 className="text-sm font-semibold">{plan.tier}</h3>
                    <span className="font-mono tabular-nums text-sm font-bold">{plan.price}</span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{plan.audience}</p>
                  <dl className="pt-2 space-y-1.5 text-xs border-t border-slate-200 dark:border-slate-800">
                    <div className="flex justify-between">
                      <dt className="text-slate-500">Quota</dt>
                      <dd className="font-mono tabular-nums font-medium">{plan.quotaLabel}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Models</dt>
                      <dd className="text-right">{plan.models}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Isolation</dt>
                      <dd className="text-right">{plan.workspaces}</dd>
                    </div>
                  </dl>
                </div>

                <button
                  type="button"
                  disabled={isCurrent || billingBusyTier === plan.tier}
                  onClick={() => handleCheckout(plan.tier)}
                  className={`w-full rounded-md py-2 text-xs font-medium transition-colors ${
                    isCurrent
                      ? 'border border-indigo-500/40 text-indigo-600 dark:text-indigo-400 cursor-default'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                  }`}
                >
                  {isCurrent
                    ? 'Current Plan'
                    : billingBusyTier === plan.tier
                    ? 'Processing...'
                    : `Select ${plan.tier}`}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Row 3: PostgreSQL / Supabase Schema Specification */}
      <section className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950">
          <div className="flex items-center gap-2 text-sm font-semibold min-w-0">
            <Database className="w-4 h-4 text-indigo-500 shrink-0" />
            <span className="truncate sm:whitespace-normal">
              PostgreSQL / Supabase Production Schema (7 Tables)
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(POSTGRES_SCHEMA_SQL);
              setCopiedSql(true);
              setTimeout(() => setCopiedSql(false), 1600);
            }}
            className="inline-flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-700 px-3 py-1 text-xs font-medium bg-white dark:bg-slate-900 shrink-0"
          >
            {copiedSql ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedSql ? 'Copied SQL' : 'Copy SQL Schema'}</span>
          </button>
        </div>
        <pre className="max-h-72 max-w-full overflow-auto p-4 bg-slate-950 text-slate-200 font-mono text-xs leading-relaxed">
          {POSTGRES_SCHEMA_SQL}
        </pre>
      </section>
    </div>
  );
}
