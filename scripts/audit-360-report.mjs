// scripts/audit-360-report.mjs
// Issue Lifecycle Ledger + Generador de informes Markdown y Dashboard HTML interactivo
// para la Auditoría Web 360° (ScanWise + Foresight + StackRater + UX Robot).
// Sin dependencias externas; HTML 100% autocontenido (sin CDNs).
//
// Uso CLI:
//   node scripts/audit-360-report.mjs [ruta-audit-360.json]

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const PILLAR_META = {
  cwv: { label: 'Rendimiento & CWV', short: 'CWV', icon: '⚡', desc: 'LCP, CLS, FCP, TBT, TTFB, peso e imágenes.' },
  'a11y-axe': { label: 'Accesibilidad WCAG 2.2', short: 'WCAG', icon: '♿', desc: 'axe-core AA, targets táctiles y motion.' },
  'seo-aeo': { label: 'SEO Técnico & AEO', short: 'SEO/AEO', icon: '🔎', desc: 'Meta, canonical, Schema.org, landmarks e IA.' },
  'ux-cro': { label: 'UX & Conversión (CRO)', short: 'UX/CRO', icon: '🧭', desc: 'Above-the-fold, CTAs, formularios y fricción.' },
  'visual-brand': { label: 'Visual, Marca & Confianza', short: 'Marca', icon: '🎨', desc: 'Tipografía, imágenes, colisiones y copy.' },
  'security-posture': { label: 'Seguridad Web', short: 'Seguridad', icon: '🛡️', desc: 'CSP, referrer, Mixed Content, CDN y secretos.' },
};

const PILLAR_ORDER = ['cwv', 'a11y-axe', 'seo-aeo', 'ux-cro', 'visual-brand', 'security-posture'];

function normalizeTarget(target) {
  return String(target || '')
    .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z?\b/g, '<ts>')
    .replace(/\b\d+(?:\.\d+)?(?:ms|s|px|KB|MB|%)\b/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 140);
}

/**
 * Firma estable para rastrear la vida de un hallazgo entre ejecuciones.
 */
export function findingSignature(finding) {
  const raw = [
    finding.pillar || 'other',
    finding.code || 'generic',
    finding.page || '/',
    finding.viewport || 'all',
    normalizeTarget(finding.selector || finding.title || ''),
  ].join('|');
  return createHash('sha1').update(raw).digest('hex').slice(0, 14);
}

function ledgerScopeKey(auditResult) {
  const env = auditResult.env || (auditResult.isCert ? 'certificacion' : 'produccion');
  let host = 'unknown';
  try {
    host = new URL(auditResult.base).host;
  } catch {
    host = String(auditResult.base || 'unknown').replace(/[^a-z0-9.-]/gi, '_');
  }
  return `${env}::${host}`;
}

/**
 * Actualiza el registro persistente de ciclo de vida (nuevo / persistente / regresado / resuelto).
 */
export function updateAuditLedger(auditResult, reportsDir) {
  mkdirSync(reportsDir, { recursive: true });
  const ledgerFile = path.join(reportsDir, 'audit-360-ledger.json');
  let rootLedger = { version: 1, scopes: {} };
  if (existsSync(ledgerFile)) {
    try {
      const parsed = JSON.parse(readFileSync(ledgerFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.scopes) rootLedger = parsed;
    } catch { /* reiniciar ledger ilegible */ }
  }

  const scopeKey = ledgerScopeKey(auditResult);
  const scope = rootLedger.scopes[scopeKey] || { totalRuns: 0, lastRunAt: null, entries: {} };
  const nowIso = auditResult.generatedAt || new Date().toISOString();
  scope.totalRuns = (scope.totalRuns || 0) + 1;
  scope.lastRunAt = nowIso;

  const seenNow = new Set();
  const newItems = [];
  const persistentItems = [];
  const regressedItems = [];
  const resolvedItems = [];

  for (const f of auditResult.findings || []) {
    const sig = f.signature || findingSignature(f);
    f.signature = sig;
    if (seenNow.has(sig)) continue;
    seenNow.add(sig);

    const prev = scope.entries[sig];
    if (!prev) {
      scope.entries[sig] = {
        signature: sig,
        status: 'open',
        lifecycle: 'new',
        firstSeen: nowIso,
        lastSeen: nowIso,
        resolvedAt: null,
        seenRuns: 1,
        pillar: f.pillar,
        code: f.code,
        priority: f.priority,
        page: f.page,
        viewport: f.viewport,
        title: f.title,
        selector: f.selector || '',
      };
      f.lifecycle = 'new';
      f.seenRuns = 1;
      f.firstSeen = nowIso;
      newItems.push(scope.entries[sig]);
    } else if (prev.status === 'resolved') {
      prev.status = 'open';
      prev.lifecycle = 'regressed';
      prev.lastSeen = nowIso;
      prev.resolvedAt = null;
      prev.seenRuns = (prev.seenRuns || 0) + 1;
      prev.priority = f.priority;
      prev.title = f.title;
      f.lifecycle = 'regressed';
      f.seenRuns = prev.seenRuns;
      f.firstSeen = prev.firstSeen;
      regressedItems.push(prev);
    } else {
      prev.lifecycle = 'persistent';
      prev.lastSeen = nowIso;
      prev.seenRuns = (prev.seenRuns || 1) + 1;
      prev.priority = f.priority;
      prev.title = f.title;
      f.lifecycle = 'persistent';
      f.seenRuns = prev.seenRuns;
      f.firstSeen = prev.firstSeen;
      persistentItems.push(prev);
    }
  }

  for (const [sig, entry] of Object.entries(scope.entries)) {
    if (entry.status === 'open' && !seenNow.has(sig)) {
      // Solo marcar como resuelto si la página fue auditada en esta pasada
      const auditedPaths = new Set((auditResult.pages || []).map((p) => p.path));
      if (entry.page === 'global' || auditedPaths.size === 0 || auditedPaths.has(entry.page)) {
        entry.status = 'resolved';
        entry.lifecycle = 'resolved';
        entry.resolvedAt = nowIso;
        resolvedItems.push(entry);
      }
    }
  }

  rootLedger.scopes[scopeKey] = scope;
  writeFileSync(ledgerFile, JSON.stringify(rootLedger, null, 2));

  return {
    scopeKey,
    totalRuns: scope.totalRuns,
    ledgerFile,
    counts: {
      new: newItems.length,
      persistent: persistentItems.length,
      regressed: regressedItems.length,
      resolved: resolvedItems.length,
      totalOpen: newItems.length + persistentItems.length + regressedItems.length,
    },
    newItems,
    persistentItems,
    regressedItems,
    resolvedItems,
  };
}

/**
 * Carga los últimos N informes históricos para delta y gráfica de tendencia.
 */
export function loadAuditHistory(reportsDir, prefix = 'audit-360', maxItems = 14) {
  if (!existsSync(reportsDir)) return [];
  const rx = new RegExp(`^${prefix}-\\d{4}-\\d{2}-\\d{2}\\.json$`);
  const files = readdirSync(reportsDir).filter((f) => rx.test(f)).sort().slice(-maxItems);
  const rows = [];
  for (const f of files) {
    try {
      const d = JSON.parse(readFileSync(path.join(reportsDir, f), 'utf8'));
      const dateMatch = f.match(/(\d{4}-\d{2}-\d{2})/);
      rows.push({
        file: f,
        date: dateMatch ? dateMatch[1] : String(d.generatedAt || '').slice(0, 10),
        overallScore: Number(d.overallScore ?? 0),
        grade: d.grade || '—',
        pillars: Object.fromEntries(
          PILLAR_ORDER.map((k) => [k, Number(d.pillars?.[k]?.score ?? 0)])
        ),
        findingsCount: Array.isArray(d.findings) ? d.findings.length : 0,
      });
    } catch { /* ignorar archivo dañado */ }
  }
  return rows;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function scoreColor(score) {
  if (score >= 90) return '#2E7D32';
  if (score >= 75) return '#8C6D46';
  if (score >= 60) return '#D97706';
  return '#C62828';
}

function cwvClass(metric, val) {
  if (val == null || Number.isNaN(Number(val))) return 'muted';
  const v = Number(val);
  if (metric === 'lcp') return v <= 2500 ? 'good' : v <= 4000 ? 'warn' : 'bad';
  if (metric === 'cls') return v <= 0.1 ? 'good' : v <= 0.25 ? 'warn' : 'bad';
  if (metric === 'fcp') return v <= 1800 ? 'good' : v <= 3000 ? 'warn' : 'bad';
  if (metric === 'tbt') return v <= 200 ? 'good' : v <= 600 ? 'warn' : 'bad';
  if (metric === 'ttfb') return v <= 600 ? 'good' : v <= 1200 ? 'warn' : 'bad';
  return 'neutral';
}

function fmtMs(val) {
  if (val == null || Number.isNaN(Number(val))) return '—';
  const n = Number(val);
  return n >= 1000 ? `${(n / 1000).toFixed(2)}s` : `${Math.round(n)}ms`;
}

function fmtCls(val) {
  if (val == null || Number.isNaN(Number(val))) return '—';
  return Number(val).toFixed(3);
}

/**
 * Construye un prompt listo para pegar en Antigravity/OpenCode (estilo ScanWise).
 */
export function buildFixPrompt(finding) {
  const files = (finding.files || []).join(', ') || 'revisar HTML/CSS/JS correspondiente';
  return [
    `Corrige este hallazgo de la Auditoría Web 360° en GEN Yoga:`,
    `- Pilar: ${PILLAR_META[finding.pillar]?.label || finding.pillar} (${finding.priority})`,
    `- Problema: ${finding.title}`,
    `- Página / Viewport: ${finding.page} (${finding.viewport || 'ambos'})`,
    finding.selector ? `- Selector CSS: ${finding.selector}` : '',
    `- Evidencia: ${finding.detail}`,
    `- Archivos sugeridos: ${files}`,
    `- Acción esperada: ${finding.fix || 'Corregir la causa raíz con cambios mínimos.'}`,
    `- Regla: si modificas .html/.js/.css, replica en ultima version/ (+ app android/www y app ios/www si aplica) y verifica con npm run audit:360.`,
  ].filter(Boolean).join('\n');
}

/**
 * Genera el informe Markdown ejecutivo (para archivo .md y $GITHUB_STEP_SUMMARY).
 */
export function renderAuditMarkdown(auditResult, ledger, history = []) {
  const L = [];
  const envLabel = auditResult.env === 'certificacion' ? 'Certificación' : 'Producción';
  const prev = history.length >= 2 ? history[history.length - 2] : null;
  const delta = prev ? auditResult.overallScore - prev.overallScore : null;
  const deltaStr = delta == null ? '' : ` (${delta >= 0 ? `+${delta}` : delta} pts vs anterior)`;
  const c = ledger?.counts || auditResult.lifecycle || { new: 0, persistent: 0, regressed: 0, resolved: 0, totalOpen: (auditResult.findings || []).length };

  L.push(`## 🧭 Auditoría Web 360° · ${envLabel} — **${auditResult.overallScore}/100 (${auditResult.grade})**${deltaStr}`);
  L.push('');
  L.push(`> Base: [${auditResult.base}](${auditResult.base}) · Fecha: \`${String(auditResult.generatedAt).slice(0, 19).replace('T', ' ')} UTC\` · Páginas: **${(auditResult.pages || []).length}** · Duración: **${((auditResult.durationMs || 0) / 1000).toFixed(1)}s**`);
  L.push(`> Ciclo de vida: 🆕 **${c.new}** nuevos · 🔁 **${c.persistent}** persistentes · ♻️ **${c.regressed}** regresiones · ✅ **${c.resolved}** resueltos`);
  L.push('');

  L.push('### Scorecard por Pilar (6 dimensiones)');
  L.push('');
  L.push('| Pilar | Puntuación | Estado | Hallazgos |');
  L.push('| :--- | :---: | :---: | :---: |');
  for (const key of PILLAR_ORDER) {
    const p = auditResult.pillars?.[key];
    if (!p) continue;
    const meta = PILLAR_META[key];
    const icon = p.score >= 90 ? '🟢' : p.score >= 75 ? '🔵' : p.score >= 60 ? '🟠' : '🔴';
    L.push(`| ${meta.icon} **${meta.label}** | **${p.score}/100** | ${icon} ${p.grade} | ${p.count} |`);
  }
  L.push('');

  if ((auditResult.cwvSummary || []).length) {
    L.push('### ⚡ Core Web Vitals (Móvil / Escritorio)');
    L.push('');
    L.push('| Página | Viewport | LCP | CLS | FCP | TBT | TTFB | Peso | DOM |');
    L.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
    for (const row of auditResult.cwvSummary) {
      L.push(`| \`${row.page}\` | ${row.viewport} | ${fmtMs(row.lcp)} | ${fmtCls(row.cls)} | ${fmtMs(row.fcp)} | ${fmtMs(row.tbt)} | ${fmtMs(row.ttfb)} | ${row.totalKb}KB | ${row.domNodes} |`);
    }
    L.push('');
  }

  if (auditResult.psi?.available) {
    const lh = auditResult.psi.lighthouse || {};
    L.push('### 🌐 Datos de Campo (CrUX / PageSpeed Insights Móvil)');
    L.push('');
    L.push(`- Lighthouse: Perf **${lh.performance ?? '—'}** · A11y **${lh.accessibility ?? '—'}** · SEO **${lh.seo ?? '—'}** · Best Practices **${lh.bestPractices ?? '—'}**`);
    if (auditResult.psi.crux) {
      const cx = auditResult.psi.crux;
      L.push(`- CrUX (${cx.overall || 'sin datos'}): LCP ${cx.lcp ?? '—'} · INP ${cx.inp ?? '—'} · CLS ${cx.cls ?? '—'}`);
    }
    L.push('');
  }

  const findings = auditResult.findings || [];
  if (findings.length) {
    L.push(`### 🎯 Top Hallazgos Priorizados (${findings.length} totales)`);
    L.push('');
    L.push('| Prio | Pilar | Página | Hallazgo | Estado |');
    L.push('| :---: | :--- | :--- | :--- | :---: |');
    for (const f of findings.slice(0, 15)) {
      const badge = f.priority === 'P1' ? '🔴 P1' : f.priority === 'P2' ? '🟠 P2' : '🟡 P3';
      const life = f.lifecycle === 'new' ? '🆕' : f.lifecycle === 'regressed' ? '♻️' : `🔁 ×${f.seenRuns || 1}`;
      L.push(`| ${badge} | ${PILLAR_META[f.pillar]?.short || f.pillar} | \`${f.page}\` | ${String(f.title).replace(/\|/g, '\\|')} | ${life} |`);
    }
    L.push('');
  }

  if (auditResult.aiReview?.enabled) {
    L.push('### 🤖 Síntesis Estratégica IA (UX / CRO)');
    L.push('');
    if (auditResult.aiReview.valueProposition?.summary) {
      L.push(`- **Propuesta de valor (${auditResult.aiReview.valueProposition.score}/100):** ${auditResult.aiReview.valueProposition.summary}`);
    }
    if (auditResult.aiReview.differentiation?.summary) {
      L.push(`- **Diferenciación (${auditResult.aiReview.differentiation.score}/100):** ${auditResult.aiReview.differentiation.summary}`);
    }
    for (const qw of (auditResult.aiReview.quickWins || []).slice(0, 3)) {
      L.push(`- ⚡ *Quick win*: ${qw.action}`);
    }
    L.push('');
  }

  L.push(`---`);
  L.push(`*Informe visual interactivo: \`nightly-reports/${auditResult.artifacts?.htmlLatest || 'auditoria-web-latest.html'}\` (descargable en los artefactos de CI).*`);
  return L.join('\n');
}

function buildRadarSvg(pillars) {
  const size = 280;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 92;
  const keys = PILLAR_ORDER;
  const n = keys.length;

  const point = (idx, ratio) => {
    const angle = (Math.PI * 2 * idx) / n - Math.PI / 2;
    return [cx + Math.cos(angle) * maxR * ratio, cy + Math.sin(angle) * maxR * ratio];
  };

  const rings = [0.25, 0.5, 0.75, 1].map((r) => {
    const pts = keys.map((_, i) => point(i, r).map((v) => v.toFixed(1)).join(',')).join(' ');
    return `<polygon points="${pts}" fill="none" stroke="#E5DEC9" stroke-width="1" />`;
  }).join('');

  const axes = keys.map((k, i) => {
    const [x, y] = point(i, 1);
    const [lx, ly] = point(i, 1.24);
    const score = pillars?.[k]?.score ?? 0;
    return `
      <line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#E5DEC9" stroke-width="1" />
      <text x="${lx.toFixed(1)}" y="${(ly - 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="#2C2A29">${escapeHtml(PILLAR_META[k].short)}</text>
      <text x="${lx.toFixed(1)}" y="${(ly + 10).toFixed(1)}" text-anchor="middle" font-size="10" fill="${scoreColor(score)}">${score}</text>
    `;
  }).join('');

  const dataPts = keys.map((k, i) => {
    const val = Math.max(0, Math.min(100, Number(pillars?.[k]?.score ?? 0))) / 100;
    return point(i, val).map((v) => v.toFixed(1)).join(',');
  }).join(' ');

  const dots = keys.map((k, i) => {
    const val = Math.max(0, Math.min(100, Number(pillars?.[k]?.score ?? 0))) / 100;
    const [x, y] = point(i, val);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${scoreColor(pillars?.[k]?.score ?? 0)}" stroke="#FAF7F2" stroke-width="1.5" />`;
  }).join('');

  return `<svg viewBox="0 0 ${size} ${size}" class="radar-svg" role="img" aria-label="Gráfico radar de los 6 pilares">${rings}${axes}<polygon points="${dataPts}" fill="rgba(140,109,70,0.22)" stroke="#8C6D46" stroke-width="2.2" />${dots}</svg>`;
}

function buildTrendSvg(history) {
  if (!history || history.length < 2) {
    return `<div class="empty-trend">Se necesitan al menos 2 ejecuciones históricas para dibujar la tendencia.</div>`;
  }
  const w = 720;
  const h = 170;
  const padL = 36;
  const padR = 20;
  const padT = 16;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const xAt = (i) => padL + (plotW * i) / Math.max(1, history.length - 1);
  const yAt = (score) => padT + plotH * (1 - Math.max(0, Math.min(100, score)) / 100);

  const grid = [0, 50, 75, 100].map((v) => {
    const y = yAt(v).toFixed(1);
    return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="#EAE3D2" stroke-dasharray="3 3" /><text x="${padL - 8}" y="${Number(y) + 3}" text-anchor="end" font-size="10" fill="#7A736A">${v}</text>`;
  }).join('');

  const linePts = history.map((d, i) => `${xAt(i).toFixed(1)},${yAt(d.overallScore).toFixed(1)}`).join(' ');
  const dots = history.map((d, i) => {
    const x = xAt(i).toFixed(1);
    const y = yAt(d.overallScore).toFixed(1);
    return `<circle cx="${x}" cy="${y}" r="4" fill="${scoreColor(d.overallScore)}" stroke="#FFF" stroke-width="1.5"><title>${escapeHtml(d.date)}: ${d.overallScore}/100 (${d.grade})</title></circle><text x="${x}" y="${h - 10}" text-anchor="middle" font-size="9.5" fill="#7A736A">${escapeHtml(d.date.slice(5))}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${w} ${h}" class="trend-svg" role="img" aria-label="Tendencia histórica de puntuación">${grid}<polyline points="${linePts}" fill="none" stroke="#8C6D46" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />${dots}</svg>`;
}

function deterministicSynthesis(auditResult) {
  const sorted = PILLAR_ORDER
    .map((k) => ({ key: k, ...(auditResult.pillars?.[k] || { score: 0, label: PILLAR_META[k].label }) }))
    .sort((a, b) => a.score - b.score);
  const weakest = sorted.slice(0, 2);
  const strongest = sorted.slice(-2).reverse();
  const p1Count = (auditResult.findings || []).filter((f) => f.priority === 'P1').length;
  const p2Count = (auditResult.findings || []).filter((f) => f.priority === 'P2').length;

  return {
    strongest,
    weakest,
    summary: p1Count > 0
      ? `Prioridad inmediata: resolver ${p1Count} hallazgo(s) P1 antes de optimizar detalles menores. Las áreas con más margen son ${weakest.map((w) => w.label).join(' y ')}.`
      : p2Count > 0
        ? `Base sólida sin bloqueos críticos. El mayor retorno rápido está en atacar ${p2Count} mejora(s) P2 centradas en ${weakest.map((w) => w.label).join(' y ')}.`
        : `Postura global sobresaliente. Mantener vigilancia continua y pulir las oportunidades P3 en ${weakest[0]?.label || 'todos los pilares'}.`,
  };
}

/**
 * Genera el Dashboard HTML 100% autocontenido (sin dependencias externas ni CDNs).
 */
export function renderAuditDashboardHtml(auditResult, ledger, history = []) {
  const findings = (auditResult.findings || []).map((f, idx) => ({
    ...f,
    _idx: idx,
    prompt: buildFixPrompt(f),
  }));
  const resolved = ledger?.resolvedItems || [];
  const counts = ledger?.counts || { new: 0, persistent: 0, regressed: 0, resolved: 0, totalOpen: findings.length };
  const p1 = findings.filter((f) => f.priority === 'P1').length;
  const p2 = findings.filter((f) => f.priority === 'P2').length;
  const p3 = findings.filter((f) => f.priority === 'P3').length;
  const prev = history.length >= 2 ? history[history.length - 2] : null;
  const delta = prev ? auditResult.overallScore - prev.overallScore : null;
  const envLabel = auditResult.env === 'certificacion' ? 'Certificación' : 'Producción';
  const synth = deterministicSynthesis(auditResult);

  const pillarCards = PILLAR_ORDER.map((k) => {
    const p = auditResult.pillars?.[k] || { score: 0, grade: '—', count: 0, label: PILLAR_META[k].label };
    const meta = PILLAR_META[k];
    const color = scoreColor(p.score);
    return `
      <div class="pillar-card" data-pillar-card="${k}">
        <div class="pillar-head">
          <span>${meta.icon} <strong>${escapeHtml(meta.label)}</strong></span>
          <span class="pillar-score" style="color:${color}">${p.score}</span>
        </div>
        <div class="bar-bg"><div class="bar-fill" style="width:${p.score}%;background:${color}"></div></div>
        <div class="pillar-foot">
          <span>${escapeHtml(meta.desc)}</span>
          <span class="badge-soft">${p.count} hallazgo${p.count === 1 ? '' : 's'}</span>
        </div>
      </div>
    `;
  }).join('');

  const cwvRows = (auditResult.cwvSummary || []).map((r) => `
    <tr>
      <td><code>${escapeHtml(r.page)}</code></td>
      <td><span class="vp-pill">${escapeHtml(r.viewport)}</span></td>
      <td class="cwv-${cwvClass('lcp', r.lcp)}">${fmtMs(r.lcp)}</td>
      <td class="cwv-${cwvClass('cls', r.cls)}">${fmtCls(r.cls)}</td>
      <td class="cwv-${cwvClass('fcp', r.fcp)}">${fmtMs(r.fcp)}</td>
      <td class="cwv-${cwvClass('tbt', r.tbt)}">${fmtMs(r.tbt)}</td>
      <td class="cwv-${cwvClass('ttfb', r.ttfb)}">${fmtMs(r.ttfb)}</td>
      <td>${r.totalKb} KB</td>
      <td>${r.domNodes}</td>
      <td class="mono-sm">${escapeHtml(r.lcpElement || '—')}</td>
    </tr>
  `).join('');

  const shots = auditResult.screenshots || [];
  const galleryHtml = shots.length
    ? shots.map((s) => `
      <figure class="shot-card" onclick="openLightbox('${escapeHtml(s.relPath)}', '${escapeHtml(s.label)}')">
        <img src="${escapeHtml(s.relPath)}" alt="${escapeHtml(s.label)}" loading="lazy" />
        <figcaption>
          <strong>${escapeHtml(s.page)}</strong>
          <span>${escapeHtml(s.viewport)}${s.annotated ? ' · Anotada #' : ' · Limpia'}</span>
        </figcaption>
      </figure>
    `).join('')
    : '<p class="muted">No se generaron capturas en esta ejecución.</p>';

  const findingsJson = JSON.stringify(findings).replace(/</g, '\\u003c');
  const resolvedJson = JSON.stringify(resolved).replace(/</g, '\\u003c');
  const ai = auditResult.aiReview;

  const aiHtml = ai?.enabled
    ? `
      <div class="ai-grid">
        ${ai.valueProposition ? `<div class="ai-box"><h4>Propuesta de valor (${ai.valueProposition.score}/100)</h4><p>${escapeHtml(ai.valueProposition.summary)}</p><ul>${(ai.valueProposition.strengths || []).map((x) => `<li>✅ ${escapeHtml(x)}</li>`).join('')}${(ai.valueProposition.gaps || []).map((x) => `<li>⚠️ ${escapeHtml(x)}</li>`).join('')}</ul></div>` : ''}
        ${ai.differentiation ? `<div class="ai-box"><h4>Diferenciación (${ai.differentiation.score}/100)</h4><p>${escapeHtml(ai.differentiation.summary)}</p><ul>${(ai.differentiation.opportunities || []).map((x) => `<li>💡 ${escapeHtml(x)}</li>`).join('')}</ul></div>` : ''}
        ${(ai.conversionLeaks || []).length ? `<div class="ai-box"><h4>Fugas de conversión</h4><ul>${ai.conversionLeaks.map((l) => `<li><strong>${escapeHtml(l.page)}</strong>: ${escapeHtml(l.issue)} — <em>${escapeHtml(l.recommendation)}</em></li>`).join('')}</ul></div>` : ''}
        ${(ai.quickWins || []).length ? `<div class="ai-box"><h4>Quick Wins</h4><ul>${ai.quickWins.map((q) => `<li>⚡ ${escapeHtml(q.action)} <span class="muted">(${escapeHtml(q.expectedEffect)})</span></li>`).join('')}</ul></div>` : ''}
      </div>
      <p class="muted small">Generado por ${escapeHtml(ai.provider)} (${escapeHtml(ai.model)}) el ${escapeHtml(String(ai.generatedAt || '').slice(0, 19).replace('T', ' '))} UTC.</p>
    `
    : `
      <p class="synth-lead">${escapeHtml(synth.summary)}</p>
      <div class="ai-grid">
        <div class="ai-box">
          <h4>🟢 Pilares más fuertes</h4>
          <ul>${synth.strongest.map((p) => `<li><strong>${escapeHtml(p.label)}</strong>: ${p.score}/100</li>`).join('')}</ul>
        </div>
        <div class="ai-box">
          <h4>🎯 Mayores palancas de mejora</h4>
          <ul>${synth.weakest.map((p) => `<li><strong>${escapeHtml(p.label)}</strong>: ${p.score}/100</li>`).join('')}</ul>
        </div>
      </div>
      <p class="muted small">Modo 100% determinista gratuito (${escapeHtml(ai?.reason || ai?.error || 'sin LLM configurado')}). Para añadir revisión cualitativa opcional ejecuta <code>npm run audit:360:full</code> con <code>GEMINI_API_KEY</code>, <code>ANTHROPIC_API_KEY</code> o <code>OPENAI_API_KEY</code>.</p>
    `;

  const psiBlock = auditResult.psi?.available
    ? `
      <div class="psi-banner">
        <strong>🌐 Google PageSpeed Insights / CrUX (móvil):</strong>
        <span>Perf <b>${auditResult.psi.lighthouse?.performance ?? '—'}</b></span>
        <span>A11y <b>${auditResult.psi.lighthouse?.accessibility ?? '—'}</b></span>
        <span>SEO <b>${auditResult.psi.lighthouse?.seo ?? '—'}</b></span>
        <span>Best Practices <b>${auditResult.psi.lighthouse?.bestPractices ?? '—'}</b></span>
        ${auditResult.psi.crux?.overall ? `<span>CrUX: <b>${escapeHtml(auditResult.psi.crux.overall)}</b> (LCP ${escapeHtml(auditResult.psi.crux.lcp || '—')} · INP ${escapeHtml(auditResult.psi.crux.inp || '—')} · CLS ${escapeHtml(auditResult.psi.crux.cls || '—')})</span>` : ''}
      </div>
    `
    : auditResult.psi?.reason
      ? `<p class="muted small psi-note">ℹ️ PageSpeed Insights / CrUX: ${escapeHtml(auditResult.psi.reason)}</p>`
      : '';

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Auditoría Web 360° · GEN Yoga (${escapeHtml(envLabel)})</title>
  <style>
    :root {
      --bg: #FAF7F2; --card: #FFFFFF; --ink: #2C2A29; --muted: #6E675F;
      --border: #E5DEC9; --accent: #8C6D46; --accent-soft: #F2ECE0;
      --good: #2E7D32; --warn: #D97706; --bad: #C62828;
      --radius: 14px; --shadow: 0 4px 20px rgba(44,42,41,0.06);
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.5; }
    .wrap { max-width: 1220px; margin: 0 auto; padding: 28px 20px 60px; }
    header.hero { display: flex; flex-wrap: wrap; gap: 24px; justify-content: space-between; align-items: center; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 24px 28px; box-shadow: var(--shadow); }
    .hero-title h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -0.02em; }
    .hero-meta { color: var(--muted); font-size: 13px; display: flex; flex-wrap: wrap; gap: 10px 16px; }
    .score-ring { display: flex; align-items: center; gap: 18px; }
    .score-badge { width: 92px; height: 92px; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; border: 6px solid ${scoreColor(auditResult.overallScore)}; background: var(--bg); }
    .score-badge .num { font-size: 30px; font-weight: 800; line-height: 1; color: ${scoreColor(auditResult.overallScore)}; }
    .score-badge .grade { font-size: 12px; font-weight: 700; color: var(--muted); margin-top: 2px; }
    .kpi-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-top: 16px; }
    .kpi { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; text-align: center; }
    .kpi strong { display: block; font-size: 22px; line-height: 1.1; }
    .kpi span { font-size: 12px; color: var(--muted); }
    .kpi.p1 strong { color: var(--bad); } .kpi.p2 strong { color: var(--warn); } .kpi.p3 strong { color: var(--accent); } .kpi.res strong { color: var(--good); }
    section { margin-top: 26px; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 22px 24px; box-shadow: var(--shadow); }
    section h2 { margin: 0 0 14px; font-size: 18px; display: flex; align-items: center; gap: 8px; }
    .scorecard-grid { display: grid; grid-template-columns: minmax(250px, 300px) 1fr; gap: 22px; align-items: center; }
    @media (max-width: 820px) { .scorecard-grid { grid-template-columns: 1fr; } }
    .radar-svg { width: 100%; max-width: 280px; margin: 0 auto; display: block; }
    .pillars-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
    .pillar-card { border: 1px solid var(--border); border-radius: 12px; padding: 14px; background: var(--bg); }
    .pillar-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; font-size: 14px; }
    .pillar-score { font-size: 22px; font-weight: 800; }
    .bar-bg { height: 8px; background: #EAE3D2; border-radius: 99px; overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 99px; }
    .pillar-foot { margin-top: 8px; display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; font-size: 11.5px; color: var(--muted); }
    .badge-soft { background: var(--card); border: 1px solid var(--border); padding: 1px 7px; border-radius: 99px; white-space: nowrap; font-weight: 600; color: var(--ink); }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); }
    th { font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); background: var(--bg); }
    code { background: var(--accent-soft); padding: 2px 5px; border-radius: 5px; font-size: 12px; }
    .mono-sm { font-family: ui-monospace, monospace; font-size: 11px; color: var(--muted); max-width: 190px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .vp-pill { background: var(--accent-soft); padding: 2px 8px; border-radius: 99px; font-size: 11.5px; font-weight: 600; }
    .cwv-good { color: var(--good); font-weight: 700; } .cwv-warn { color: var(--warn); font-weight: 700; } .cwv-bad { color: var(--bad); font-weight: 700; }
    .psi-banner { margin-top: 12px; padding: 10px 14px; border-radius: 10px; background: var(--accent-soft); font-size: 13px; display: flex; flex-wrap: wrap; gap: 10px 18px; }
    .psi-note { margin: 10px 0 0; }
    .gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }
    .shot-card { margin: 0; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; background: var(--bg); cursor: zoom-in; transition: transform .15s; }
    .shot-card:hover { transform: translateY(-2px); }
    .shot-card img { width: 100%; height: 220px; object-fit: cover; object-position: top; display: block; background: #EEE; }
    .shot-card figcaption { padding: 8px 10px; font-size: 12px; display: flex; justify-content: space-between; gap: 6px; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; align-items: center; }
    .tab-btn { border: 1px solid var(--border); background: var(--bg); color: var(--ink); padding: 6px 12px; border-radius: 99px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
    .tab-btn.active { background: var(--ink); color: #FFF; border-color: var(--ink); }
    select, input[type="search"] { border: 1px solid var(--border); border-radius: 9px; padding: 6px 10px; font-size: 13px; background: #FFF; color: var(--ink); }
    .finding { border: 1px solid var(--border); border-left: 4px solid var(--accent); border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; background: #FFFEFC; }
    .finding.P1 { border-left-color: var(--bad); } .finding.P2 { border-left-color: var(--warn); } .finding.P3 { border-left-color: var(--accent); }
    .finding.resolved { border-left-color: var(--good); opacity: 0.9; }
    .finding-top { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: center; margin-bottom: 4px; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 11.5px; }
    .tag { padding: 2px 7px; border-radius: 99px; font-weight: 700; font-size: 11px; }
    .tag.P1 { background: #FDECEC; color: var(--bad); } .tag.P2 { background: #FEF3C7; color: #92400E; } .tag.P3 { background: var(--accent-soft); color: var(--accent); }
    .tag.life { background: #EFF6FF; color: #1D4ED8; } .tag.ok { background: #E8F5E9; color: var(--good); }
    .finding p { margin: 4px 0; font-size: 13px; }
    .finding-meta { font-size: 12px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 6px; }
    .copy-btn { border: 1px solid var(--accent); background: transparent; color: var(--accent); padding: 4px 10px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .copy-btn:hover { background: var(--accent); color: #FFF; }
    .trend-svg { width: 100%; height: auto; display: block; }
    .empty-trend { color: var(--muted); font-size: 13px; padding: 12px; background: var(--bg); border-radius: 10px; }
    .ai-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .ai-box { background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 14px; }
    .ai-box h4 { margin: 0 0 6px; font-size: 14px; }
    .ai-box ul { margin: 6px 0 0; padding-left: 18px; font-size: 13px; }
    .synth-lead { font-size: 14.5px; margin: 0 0 12px; font-weight: 500; }
    .muted { color: var(--muted); } .small { font-size: 12px; }
    .lightbox { position: fixed; inset: 0; background: rgba(0,0,0,.8); display: none; align-items: center; justify-content: center; padding: 20px; z-index: 9999; }
    .lightbox.open { display: flex; }
    .lightbox-inner { max-width: 92vw; max-height: 92vh; text-align: center; }
    .lightbox img { max-width: 100%; max-height: 82vh; border-radius: 10px; background: #FFF; }
    .lightbox p { color: #FFF; margin: 10px 0 0; font-size: 13px; }
    .print-btn { border: 1px solid var(--border); background: var(--bg); padding: 6px 12px; border-radius: 9px; font-size: 12.5px; font-weight: 600; cursor: pointer; }
    @media print { .toolbar, .copy-btn, .print-btn, .lightbox { display: none !important; } body { background: #FFF; } section, header.hero { box-shadow: none; break-inside: avoid; } }
  </style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="hero-title">
      <h1>🧭 Auditoría Web 360° · GEN Yoga</h1>
      <div class="hero-meta">
        <span>Entorno: <strong>${escapeHtml(envLabel)}</strong></span>
        <span>URL: <a href="${escapeHtml(auditResult.base)}" target="_blank" rel="noopener noreferrer">${escapeHtml(auditResult.base)}</a></span>
        <span>Fecha: <strong>${escapeHtml(String(auditResult.generatedAt || '').slice(0, 19).replace('T', ' '))} UTC</strong></span>
        <span>Páginas: <strong>${(auditResult.pages || []).length}</strong></span>
        <span>Duración: <strong>${((auditResult.durationMs || 0) / 1000).toFixed(1)}s</strong></span>
        <button class="print-btn" onclick="window.print()">🖨️ Imprimir / PDF</button>
      </div>
    </div>
    <div class="score-ring">
      <div class="score-badge">
        <span class="num">${auditResult.overallScore}</span>
        <span class="grade">Nota ${escapeHtml(auditResult.grade)}</span>
      </div>
      <div>
        <div style="font-size:13px;font-weight:700">Salud global</div>
        <div class="muted small">${delta == null ? 'Primera referencia' : `${delta >= 0 ? '▲ +' : '▼ '}${delta} pts vs pasada anterior`}</div>
        <div class="muted small">Ejecución #${ledger?.totalRuns || 1}</div>
      </div>
    </div>
  </header>

  <div class="kpi-strip">
    <div class="kpi p1"><strong>${p1}</strong><span>Críticos (P1)</span></div>
    <div class="kpi p2"><strong>${p2}</strong><span>Prioritarios (P2)</span></div>
    <div class="kpi p3"><strong>${p3}</strong><span>Oportunidades (P3)</span></div>
    <div class="kpi"><strong>${counts.new}</strong><span>🆕 Nuevos</span></div>
    <div class="kpi"><strong>${counts.persistent}</strong><span>🔁 Persistentes</span></div>
    <div class="kpi res"><strong>${counts.resolved}</strong><span>✅ Resueltos</span></div>
  </div>

  <section>
    <h2>📊 Scorecard en 6 Pilares</h2>
    <div class="scorecard-grid">
      <div>${buildRadarSvg(auditResult.pillars)}</div>
      <div class="pillars-grid">${pillarCards}</div>
    </div>
  </section>

  <section>
    <h2>⚡ Core Web Vitals & Rendimiento</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>Página</th><th>Viewport</th><th>LCP</th><th>CLS</th><th>FCP</th><th>TBT</th><th>TTFB</th><th>Peso</th><th>DOM</th><th>Elemento LCP</th></tr>
        </thead>
        <tbody>${cwvRows || '<tr><td colspan="10" class="muted">Sin datos de rendimiento.</td></tr>'}</tbody>
      </table>
    </div>
    ${psiBlock}
  </section>

  <section>
    <h2>📸 Evidencia Visual (Limpia y Anotada)</h2>
    <div class="gallery">${galleryHtml}</div>
  </section>

  <section>
    <h2>🎯 Rastreador de Incidencias & Prompts para IA</h2>
    <div class="toolbar">
      <button class="tab-btn active" data-filter="all">Todos (${findings.length})</button>
      <button class="tab-btn" data-filter="P1">P1 (${p1})</button>
      <button class="tab-btn" data-filter="P2">P2 (${p2})</button>
      <button class="tab-btn" data-filter="P3">P3 (${p3})</button>
      <button class="tab-btn" data-filter="new">🆕 Nuevos (${counts.new})</button>
      <button class="tab-btn" data-filter="resolved">✅ Resueltos (${resolved.length})</button>
      <select id="pillarFilter" aria-label="Filtrar por pilar">
        <option value="all">Todos los pilares</option>
        ${PILLAR_ORDER.map((k) => `<option value="${k}">${escapeHtml(PILLAR_META[k].label)}</option>`).join('')}
      </select>
      <input id="searchFilter" type="search" placeholder="Buscar página, regla o texto…" aria-label="Buscar incidencias" />
    </div>
    <div id="findingsList"></div>
  </section>

  <section>
    <h2>📈 Tendencia Histórica</h2>
    ${buildTrendSvg(history)}
  </section>

  <section>
    <h2>🤖 Síntesis Estratégica (UX / CRO / Marca)</h2>
    ${aiHtml}
  </section>
</div>

<div class="lightbox" id="lightbox" onclick="closeLightbox()">
  <div class="lightbox-inner" onclick="event.stopPropagation()">
    <img id="lightboxImg" src="" alt="" />
    <p id="lightboxCap"></p>
  </div>
</div>

<script>
  const FINDINGS = ${findingsJson};
  const RESOLVED = ${resolvedJson};
  const PILLAR_LABELS = ${JSON.stringify(Object.fromEntries(PILLAR_ORDER.map((k) => [k, `${PILLAR_META[k].icon} ${PILLAR_META[k].short}`])))};
  let activeTab = 'all';

  function esc(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function render() {
    const pillar = document.getElementById('pillarFilter').value;
    const q = (document.getElementById('searchFilter').value || '').toLowerCase().trim();
    const root = document.getElementById('findingsList');

    if (activeTab === 'resolved') {
      const list = RESOLVED.filter((r) => (pillar === 'all' || r.pillar === pillar) && (!q || JSON.stringify(r).toLowerCase().includes(q)));
      if (!list.length) {
        root.innerHTML = '<p class="muted">No hay incidencias resueltas registradas en esta pasada.</p>';
        return;
      }
      root.innerHTML = list.map((r) => (
        '<div class="finding resolved">' +
          '<div class="finding-top"><strong>' + esc(r.title) + '</strong><div class="tags"><span class="tag ok">✅ Resuelto</span><span class="badge-soft">' + esc(PILLAR_LABELS[r.pillar] || r.pillar) + '</span></div></div>' +
          '<div class="finding-meta"><span>Página: <code>' + esc(r.page) + '</code></span><span>Resuelto: ' + esc(String(r.resolvedAt || '').slice(0, 10)) + '</span></div>' +
        '</div>'
      )).join('');
      return;
    }

    const list = FINDINGS.filter((f) => {
      if (activeTab === 'P1' || activeTab === 'P2' || activeTab === 'P3') {
        if (f.priority !== activeTab) return false;
      } else if (activeTab === 'new') {
        if (f.lifecycle !== 'new' && f.lifecycle !== 'regressed') return false;
      }
      if (pillar !== 'all' && f.pillar !== pillar) return false;
      if (q && !((f.title + ' ' + f.detail + ' ' + f.page + ' ' + (f.selector || '') + ' ' + f.code).toLowerCase().includes(q))) return false;
      return true;
    });

    if (!list.length) {
      root.innerHTML = '<p class="muted">Sin hallazgos con los filtros actuales.</p>';
      return;
    }

    root.innerHTML = list.map((f) => {
      const life = f.lifecycle === 'new' ? '🆕 Nuevo' : f.lifecycle === 'regressed' ? '♻️ Regresión' : '🔁 ×' + (f.seenRuns || 1);
      const files = (f.files || []).map((x) => '<code>' + esc(x) + '</code>').join(' ');
      return (
        '<div class="finding ' + esc(f.priority) + '">' +
          '<div class="finding-top">' +
            '<strong>' + esc(f.title) + '</strong>' +
            '<div class="tags">' +
              '<span class="tag ' + esc(f.priority) + '">' + esc(f.priority) + '</span>' +
              '<span class="badge-soft">' + esc(PILLAR_LABELS[f.pillar] || f.pillar) + '</span>' +
              '<span class="tag life">' + esc(life) + '</span>' +
              '<button class="copy-btn" data-idx="' + f._idx + '">📋 Copiar prompt IA</button>' +
            '</div>' +
          '</div>' +
          '<p>' + esc(f.detail) + '</p>' +
          (f.fix ? '<p class="muted"><strong>Fix sugerido:</strong> ' + esc(f.fix) + '</p>' : '') +
          '<div class="finding-meta">' +
            '<span>Página: <code>' + esc(f.page) + '</code> (' + esc(f.viewport || 'ambos') + ')</span>' +
            (f.selector ? '<span>Selector: <code>' + esc(f.selector) + '</code></span>' : '') +
            (files ? '<span>Archivos: ' + files + '</span>' : '') +
          '</div>' +
        '</div>'
      );
    }).join('');

    root.querySelectorAll('.copy-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-idx'));
        const item = FINDINGS.find((x) => x._idx === idx);
        if (!item) return;
        navigator.clipboard?.writeText(item.prompt).then(() => {
          btn.textContent = '✅ Copiado';
          setTimeout(() => { btn.textContent = '📋 Copiar prompt IA'; }, 1600);
        }).catch(() => {
          prompt('Copia este prompt para la IA:', item.prompt);
        });
      });
    });
  }

  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      activeTab = b.getAttribute('data-filter');
      render();
    });
  });
  document.getElementById('pillarFilter').addEventListener('change', render);
  document.getElementById('searchFilter').addEventListener('input', render);

  window.openLightbox = function(src, cap) {
    document.getElementById('lightboxImg').src = src;
    document.getElementById('lightboxCap').textContent = cap || '';
    document.getElementById('lightbox').classList.add('open');
  };
  window.closeLightbox = function() {
    document.getElementById('lightbox').classList.remove('open');
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });

  render();
</script>
</body>
</html>`;
}

// ---------------------------------------------------------------- CLI suelto
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const reportsDir = path.resolve(process.cwd(), 'nightly-reports');
  const inputFile = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(reportsDir, 'audit-360-latest.json');
  if (!existsSync(inputFile)) {
    console.error(`No se encontró informe JSON en ${inputFile}. Ejecuta antes: npm run audit:360`);
    process.exit(1);
  }
  const auditResult = JSON.parse(readFileSync(inputFile, 'utf8'));
  const isCert = auditResult.env === 'certificacion';
  const prefix = isCert ? 'audit-360-cert' : 'audit-360';
  const htmlLatest = isCert ? 'auditoria-web-cert-latest.html' : 'auditoria-web-latest.html';
  const history = loadAuditHistory(reportsDir, prefix);
  const ledger = { counts: auditResult.lifecycle || { new: 0, persistent: 0, regressed: 0, resolved: 0, totalOpen: (auditResult.findings || []).length }, resolvedItems: auditResult.resolvedItems || [], totalRuns: auditResult.totalRuns || history.length || 1 };
  const date = String(auditResult.generatedAt || new Date().toISOString()).slice(0, 10);
  const htmlPath = path.join(reportsDir, htmlLatest);
  const mdPath = path.join(reportsDir, `${prefix}-${date}.md`);
  writeFileSync(htmlPath, renderAuditDashboardHtml(auditResult, ledger, history));
  writeFileSync(mdPath, renderAuditMarkdown(auditResult, ledger, history));
  console.log(`✅ Informe regenerado:\n   - HTML: ${htmlPath}\n   - MD:   ${mdPath}`);
}
