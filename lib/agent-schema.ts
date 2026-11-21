import { AgentConfig, AppFile, EvalCase, EvalVariantResult, GroundingMode } from './types';

export interface ValidationResult<T> {
  valid: boolean;
  data?: T;
  errors: string[];
}

export function validateAgentConfig(rawJson: string): ValidationResult<AgentConfig> {
  const errors: string[] = [];
  let parsed: Record<string, unknown>;

  try {
    const value = JSON.parse(rawJson);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { valid: false, errors: ['Agent schema must be a JSON object.'] };
    }
    parsed = value as Record<string, unknown>;
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON syntax: ${err instanceof Error ? err.message : 'Parse failed'}`],
    };
  }

  if (typeof parsed.name !== 'string' || !parsed.name.trim()) {
    errors.push('Missing or empty required string field: "name".');
  }
  if (typeof parsed.role !== 'string' || !parsed.role.trim()) {
    errors.push('Missing or empty required string field: "role".');
  }
  if (typeof parsed.systemPrompt !== 'string' || !parsed.systemPrompt.trim()) {
    errors.push('Missing or empty required string field: "systemPrompt".');
  }

  const temp = typeof parsed.temperature === 'number' ? parsed.temperature : 0.2;
  if (!Number.isFinite(temp) || temp < 0 || temp > 1) {
    errors.push('"temperature" must be a finite number between 0.0 and 1.0.');
  }

  const groundingMode: GroundingMode =
    parsed.groundingMode === 'creative' ? 'creative' : 'strict-grounded';

  const tools = Array.isArray(parsed.tools)
    ? parsed.tools.filter((t): t is string => typeof t === 'string')
    : [];
  const guardrails = Array.isArray(parsed.guardrails)
    ? parsed.guardrails.filter((g): g is string => typeof g === 'string')
    : [];

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    data: {
      schemaVersion: '1.0',
      id:
        typeof parsed.id === 'string' && parsed.id.trim()
          ? parsed.id.trim()
          : `agent-${Date.now()}`,
      name: (parsed.name as string).trim(),
      role: (parsed.role as string).trim(),
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : 'meta-llama/llama-3.3-70b-instruct:free',
      systemPrompt: (parsed.systemPrompt as string).trim(),
      temperature: temp,
      groundingMode,
      tools,
      guardrails,
    },
  };
}

export function serializeAgentConfig(agent: AgentConfig): string {
  return JSON.stringify(agent, null, 2);
}

/**
 * Deterministic evaluator scoring candidate responses on grounding, keyword coverage, and tone.
 */
export function evaluateAgentResponse(params: {
  evalCase: EvalCase;
  label: string;
  response: string;
  latencyMs: number;
}): EvalVariantResult {
  const lower = params.response.toLowerCase();
  const keywords = params.evalCase.expectedKeywords.map((k) => k.toLowerCase().trim()).filter(Boolean);

  let matched = 0;
  for (const kw of keywords) {
    if (lower.includes(kw)) matched += 1;
  }

  const keywordScore =
    keywords.length === 0 ? 100 : Math.round((matched / keywords.length) * 100);

  const hasCitationOrAbstention =
    /\[\d+\]|cannot verify|not in (the )?(context|sources)|insufficient evidence|unverified/i.test(
      params.response
    );
  const groundingScore = params.evalCase.mustCiteOrDecline
    ? hasCitationOrAbstention
      ? 95
      : 42
    : hasCitationOrAbstention
      ? 92
      : 78;

  const hasConciseStructure = params.response.length >= 40 && params.response.length <= 1600;
  const avoidsHype = !/\b(100% guaranteed|magic|revolutionary|miracle)\b/i.test(params.response);
  const toneScore = (hasConciseStructure ? 50 : 30) + (avoidsHype ? 45 : 15);

  const overallScore = Math.round(
    groundingScore * 0.45 + keywordScore * 0.35 + toneScore * 0.2
  );

  return {
    label: params.label,
    response: params.response,
    groundingScore,
    keywordScore,
    toneScore,
    overallScore,
    latencyMs: params.latencyMs,
  };
}

export interface SandboxValidationIssue {
  file: string;
  message: string;
}

/**
 * Runs basic static guardrails over generated App Builder sandbox files.
 */
export function validateSandboxFiles(files: AppFile[]): SandboxValidationIssue[] {
  const issues: SandboxValidationIssue[] = [];
  const htmlFile = files.find((f) => f.path === 'index.html');
  if (!htmlFile || !htmlFile.content.trim()) {
    issues.push({ file: 'index.html', message: 'Missing required index.html entrypoint.' });
  }

  for (const file of files) {
    if (file.language === 'javascript') {
      // Check balanced braces/parentheses quickly to catch truncated code
      let parens = 0;
      let braces = 0;
      for (const ch of file.content) {
        if (ch === '(') parens += 1;
        if (ch === ')') parens -= 1;
        if (ch === '{') braces += 1;
        if (ch === '}') braces -= 1;
      }
      if (parens !== 0) {
        issues.push({
          file: file.path,
          message: `Unbalanced parentheses detected (delta: ${parens}).`,
        });
      }
      if (braces !== 0) {
        issues.push({
          file: file.path,
          message: `Unbalanced curly braces detected (delta: ${braces}).`,
        });
      }
    }

    if (file.language === 'json') {
      try {
        JSON.parse(file.content);
      } catch (err) {
        issues.push({
          file: file.path,
          message: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}`,
        });
      }
    }
  }

  return issues;
}
