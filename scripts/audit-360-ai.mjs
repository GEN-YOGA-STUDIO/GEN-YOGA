// scripts/audit-360-ai.mjs
// Crítico cualitativo UX / CRO / Posicionamiento opcional (BYOK).
// 0 coste por defecto: si no hay clave LLM configurada, devuelve modo determinista.
// Sin dependencias externas (usa fetch nativo de Node 22+).

const AI_TIMEOUT_MS = 25000;

function pickProvider() {
  const gemini = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (gemini) return { provider: 'gemini', apiKey: gemini };
  if (process.env.ANTHROPIC_API_KEY) return { provider: 'anthropic', apiKey: process.env.ANTHROPIC_API_KEY };
  if (process.env.OPENAI_API_KEY) return { provider: 'openai', apiKey: process.env.OPENAI_API_KEY };
  return null;
}

function buildDigest(auditResult) {
  const landing = (auditResult.pages || []).find((p) => p.path === '/' || p.path === '/index.html') || (auditResult.pages || [])[0] || {};
  const pillars = Object.fromEntries(
    Object.entries(auditResult.pillars || {}).map(([k, v]) => [k, { score: v.score, label: v.label, issues: v.count }])
  );
  const topFindings = (auditResult.findings || []).slice(0, 12).map((f) => ({
    pillar: f.pillar,
    priority: f.priority,
    page: f.page,
    title: f.title,
    detail: String(f.detail || '').slice(0, 180),
  }));
  return {
    base: auditResult.base,
    overallScore: auditResult.overallScore,
    grade: auditResult.grade,
    pillars,
    cwvSummary: auditResult.cwvSummary || [],
    landingSnapshot: {
      title: landing.meta?.title || '',
      description: landing.meta?.description || '',
      h1: landing.ux?.h1Text || '',
      ctas: (landing.ux?.primaryCtas || []).slice(0, 6),
      entity: landing.seo?.entitySignals || {},
    },
    topFindings,
  };
}

function buildPrompt(digest) {
  return [
    'Eres un auditor senior de UX, CRO, marca y posicionamiento web (estilo Foresight + StackRater).',
    'Analiza los datos reales de esta auditoría automatizada de GEN Yoga Studio y responde EXCLUSIVAMENTE con JSON válido (sin markdown ni backticks).',
    'Estructura exacta:',
    '{',
    '  "valueProposition": { "score": 0-100, "summary": "frase clara", "strengths": ["..."], "gaps": ["..."] },',
    '  "differentiation": { "score": 0-100, "summary": "frase clara", "opportunities": ["..."] },',
    '  "conversionLeaks": [ { "severity": "high|medium|low", "page": "/", "issue": "...", "recommendation": "..." } ],',
    '  "quickWins": [ { "impact": "high|medium|low", "effort": "low|medium", "action": "...", "expectedEffect": "..." } ]',
    '}',
    'Sé concreto, accionable y en español. No inventes datos que no estén en el digest.',
    '',
    'DIGEST:',
    JSON.stringify(digest, null, 2),
  ].join('\n');
}

function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed = JSON.parse(cleaned);
  return {
    valueProposition: parsed.valueProposition || null,
    differentiation: parsed.differentiation || null,
    conversionLeaks: Array.isArray(parsed.conversionLeaks) ? parsed.conversionLeaks.slice(0, 6) : [],
    quickWins: Array.isArray(parsed.quickWins) ? parsed.quickWins.slice(0, 6) : [],
  };
}

async function callWithTimeout(url, options) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AI_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 180)}`);
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(apiKey, prompt) {
  const model = process.env.AUDIT_GEMINI_MODEL || 'gemini-2.0-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
  };
  const data = await callWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return { model, parsed: parseJsonResponse(text) };
}

async function callAnthropic(apiKey, prompt) {
  const model = process.env.AUDIT_ANTHROPIC_MODEL || 'claude-3-5-sonnet-latest';
  const data = await callWithTimeout('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 1200,
      temperature: 0.2,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const text = data?.content?.find((c) => c.type === 'text')?.text || '';
  return { model, parsed: parseJsonResponse(text) };
}

async function callOpenAI(apiKey, prompt) {
  const model = process.env.AUDIT_OPENAI_MODEL || 'gpt-4o-mini';
  const data = await callWithTimeout('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  const text = data?.choices?.[0]?.message?.content || '';
  return { model, parsed: parseJsonResponse(text) };
}

/**
 * Ejecuta una revisión cualitativa opcional con LLM (BYOK).
 * Nunca lanza excepción ni bloquea la auditoría principal.
 */
export async function runAiUxReview({ auditResult, log = () => {} }) {
  const picked = pickProvider();
  if (!picked) {
    return {
      enabled: false,
      reason: 'Sin clave LLM configurada (modo 100% determinista gratuito).',
    };
  }

  const prompt = buildPrompt(buildDigest(auditResult));
  try {
    log(`  🤖 Ejecutando revisión cualitativa IA con ${picked.provider}...`);
    const out = picked.provider === 'gemini'
      ? await callGemini(picked.apiKey, prompt)
      : picked.provider === 'anthropic'
        ? await callAnthropic(picked.apiKey, prompt)
        : await callOpenAI(picked.apiKey, prompt);
    return {
      enabled: true,
      provider: picked.provider,
      model: out.model,
      generatedAt: new Date().toISOString(),
      ...out.parsed,
    };
  } catch (err) {
    return {
      enabled: false,
      provider: picked.provider,
      error: String(err?.message || err).slice(0, 220),
    };
  }
}
