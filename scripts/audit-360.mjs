// scripts/audit-360.mjs
// Motor Autónomo de Auditoría Web 360° en 6 Pilares.
// Inspirado en ScanWise (CWV + axe-core + seguridad + prompts IA),
// Foresight (SEO/AEO + conversión), StackRater (visual/marca/copy/confianza)
// y UX Robot (heurísticas de fricción + evidencia visual anotada + ciclo de vida).
//
// Uso CLI:
//   npm run audit:360
//   node scripts/audit-360.mjs --cert
//   node scripts/audit-360.mjs --url https://genyoga.studio --psi --ai
//   node scripts/audit-360.mjs --quick --out nightly-reports
//
// Uso integrado:
//   import { runAudit360 } from './audit-360.mjs';

import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runAiUxReview } from './audit-360-ai.mjs';
import {
  findingSignature,
  loadAuditHistory,
  PILLAR_META,
  renderAuditDashboardHtml,
  renderAuditMarkdown,
  updateAuditLedger,
} from './audit-360-report.mjs';

const require = createRequire(import.meta.url);
const PILLAR_KEYS = ['cwv', 'a11y-axe', 'seo-aeo', 'ux-cro', 'visual-brand', 'security-posture'];

const FULL_PAGES = [
  '/',
  '/clases.html',
  '/tarifas.html',
  '/maestros.html',
  '/ofertas.html',
  '/consultas.html',
  '/eventos.html',
  '/profile.html',
];
const QUICK_PAGES = ['/', '/clases.html', '/tarifas.html', '/maestros.html', '/profile.html'];
const VISUAL_KEY_PAGES = new Set(['/', '/clases.html', '/tarifas.html', '/maestros.html']);
const PUBLIC_SEO_PAGES = new Set(['/', '/clases.html', '/tarifas.html', '/maestros.html', '/ofertas.html', '/consultas.html', '/eventos.html']);

const DEFAULT_TIMEOUT_MS = 20000;

function resolveAxePath() {
  try {
    return require.resolve('axe-core/axe.min.js');
  } catch {
    return null;
  }
}

function pageSlug(p) {
  if (p === '/' || p === '/index.html') return 'home';
  return p.replace(/^\/+/, '').replace(/\.html$/i, '').replace(/[^a-z0-9_-]/gi, '_') || 'page';
}

function fileHintForPage(p) {
  if (p === '/' || p === '/index.html') return ['index.html', 'tailwind-compiled.css'];
  const clean = p.replace(/^\/+/, '');
  return [clean, 'tailwind-compiled.css'];
}

function gradeOf(score) {
  if (score >= 93) return 'A+';
  if (score >= 85) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  return 'D';
}

function clampScore(n) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

async function fetchRaw(url, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' });
    const text = await res.text();
    const headers = {};
    res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { ok: true, status: res.status, ms: Date.now() - t0, headers, text, finalUrl: res.url };
  } catch (err) {
    return { ok: false, status: 0, ms: Date.now() - t0, headers: {}, text: '', error: String(err?.message || err).slice(0, 180) };
  } finally {
    clearTimeout(timer);
  }
}

async function dismissWelcome(page) {
  await page.locator('#flash-welcome-modal button[onclick="cerrarFlashWelcomeModal()"]').first()
    .click({ timeout: 2500 }).catch(() => {});
  await page.evaluate(() => {
    const m = document.getElementById('flash-welcome-modal');
    if (m) {
      m.classList.remove('pointer-events-auto', 'opacity-100');
      m.classList.add('pointer-events-none', 'opacity-0');
      m.setAttribute('aria-hidden', 'true');
    }
  }).catch(() => {});
  await page.waitForTimeout(350);
}

// Init script para recopilar Core Web Vitals antes del primer render.
const CWV_INIT_SCRIPT = () => {
  window.__gyCwv = { lcp: null, lcpElement: '', cls: 0, fcp: null, tbt: 0, longTasks: 0 };
  const shortSel = (el) => {
    if (!el || !el.tagName) return '';
    let s = el.tagName.toLowerCase();
    if (el.id) return `${s}#${el.id}`;
    const cls = typeof el.className === 'string'
      ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.')
      : '';
    return cls ? `${s}.${cls}` : s;
  };
  try {
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) {
        window.__gyCwv.lcp = Math.round(last.startTime);
        window.__gyCwv.lcpElement = shortSel(last.element);
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (!e.hadRecentInput) window.__gyCwv.cls += e.value || 0;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.name === 'first-contentful-paint') {
          window.__gyCwv.fcp = Math.round(e.startTime);
        }
      }
    }).observe({ type: 'paint', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const blocking = Math.max(0, (e.duration || 0) - 50);
        if (blocking > 0) {
          window.__gyCwv.tbt += Math.round(blocking);
          window.__gyCwv.longTasks++;
        }
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {}
};

// Recolector DOM integral para SEO/AEO, UX/CRO, Visual/Brand y Seguridad runtime.
const DOM_AUDIT_FN = ({ isLanding, isProfile, isTarifas, isMaestros, expectedOrigin, expectedHttps }) => {
  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) !== 0;
  };
  const cssSel = (el) => {
    if (!el || !el.tagName) return '';
    if (el.id) return `#${el.id}`;
    const cls = typeof el.className === 'string'
      ? el.className.trim().split(/\s+/).filter((c) => c && !c.includes(':') && !c.includes('[')).slice(0, 2).join('.')
      : '';
    return cls ? `${el.tagName.toLowerCase()}.${cls}` : el.tagName.toLowerCase();
  };
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  // --- Navigation / CWV / DOM ---
  const nav = performance.getEntriesByType('navigation')[0];
  const ttfb = nav ? Math.max(0, Math.round(nav.responseStart - nav.requestStart)) : null;
  const dcl = nav ? Math.max(0, Math.round(nav.domContentLoadedEventEnd)) : null;
  const loadMs = nav ? Math.max(0, Math.round(nav.loadEventEnd)) : null;
  const cwv = window.__gyCwv || { lcp: null, lcpElement: '', cls: 0, fcp: null, tbt: 0 };
  const domNodes = document.querySelectorAll('*').length;
  const blockingHeadScripts = [...document.querySelectorAll('head script[src]')]
    .filter((s) => !s.hasAttribute('defer') && !s.hasAttribute('async') && s.getAttribute('type') !== 'module').length;
  const blockingHeadStyles = [...document.querySelectorAll('head link[rel="stylesheet"]')].length;

  // --- Imágenes: rotas, sobredimensionadas, distorsión, sin dimensiones ---
  const imgStats = { total: 0, broken: [], oversized: [], distorted: [], noDims: 0 };
  for (const img of document.querySelectorAll('img')) {
    if (!isVisible(img)) continue;
    imgStats.total++;
    const src = img.currentSrc || img.getAttribute('src') || '';
    const r = img.getBoundingClientRect();
    if (img.complete && img.naturalWidth === 0 && src && !src.startsWith('data:')) {
      imgStats.broken.push({ src: src.slice(0, 120), selector: cssSel(img) });
      continue;
    }
    if (!img.getAttribute('width') || !img.getAttribute('height')) imgStats.noDims++;
    if (img.naturalWidth > 0 && r.width >= 150 && r.height >= 40) {
      if (img.naturalWidth > r.width * 2.2) {
        imgStats.oversized.push({
          src: src.slice(0, 100),
          nat: `${img.naturalWidth}x${img.naturalHeight}`,
          ren: `${Math.round(r.width)}x${Math.round(r.height)}`,
          selector: cssSel(img),
        });
      }
      const fit = getComputedStyle(img).objectFit;
      if (fit !== 'cover' && fit !== 'contain' && fit !== 'scale-down') {
        const natR = img.naturalWidth / Math.max(1, img.naturalHeight);
        const renR = r.width / Math.max(1, r.height);
        const diff = Math.abs(natR - renR) / Math.max(natR, renR);
        if (diff > 0.25) {
          imgStats.distorted.push({
            src: src.slice(0, 100),
            ratioDiff: Math.round(diff * 100),
            selector: cssSel(img),
          });
        }
      }
    }
  }

  // --- A11y complementaria (WCAG 2.2 2.5.8 & reduced motion) ---
  const target24 = [];
  const target44 = [];
  const isSrOnlyOrClipped = (el, r) => {
    if (el.classList.contains('sr-only') || el.classList.contains('visually-hidden')) return true;
    const s = getComputedStyle(el);
    if (s.clip === 'rect(0px, 0px, 0px, 0px)' || s.clipPath === 'inset(50%)') return true;
    if (r.width <= 2 && r.height <= 2 && s.overflow === 'hidden') return true;
    return false;
  };
  for (const el of document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, [role="button"]')) {
    if (!isVisible(el)) continue;
    const r = el.getBoundingClientRect();
    if (isSrOnlyOrClipped(el, r)) continue;
    // WCAG 2.2 2.5.8 exime enlaces en línea dentro de bloques de texto (p, li, footer, label)
    if (el.tagName === 'A' && (el.closest('p, li, footer, label, small') || getComputedStyle(el).display === 'inline')) continue;
    if (r.width < 24 || r.height < 24) {
      target24.push({ selector: cssSel(el), w: Math.round(r.width), h: Math.round(r.height), text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 32) });
    } else if (r.width < 44 || r.height < 44) {
      target44.push({ selector: cssSel(el), w: Math.round(r.width), h: Math.round(r.height) });
    }
  }
  let hasReducedMotion = false;
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules || []) {
        if (rule.cssText && rule.cssText.includes('prefers-reduced-motion')) {
          hasReducedMotion = true;
          break;
        }
      }
    } catch { /* cross-origin stylesheet */ }
    if (hasReducedMotion) break;
  }

  // --- SEO / AEO ---
  const title = (document.title || '').trim();
  const metaDesc = (document.querySelector('meta[name="description"]')?.getAttribute('content') || '').trim();
  const canonical = (document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '').trim();
  const lang = (document.documentElement.getAttribute('lang') || '').trim();
  const og = {
    title: document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '',
    description: document.querySelector('meta[property="og:description"]')?.getAttribute('content') || '',
    image: document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '',
    url: document.querySelector('meta[property="og:url"]')?.getAttribute('content') || '',
    type: document.querySelector('meta[property="og:type"]')?.getAttribute('content') || '',
  };
  const twitterCard = document.querySelector('meta[name="twitter:card"]')?.getAttribute('content') || '';

  const jsonLd = [];
  for (const sc of document.querySelectorAll('script[type="application/ld+json"]')) {
    try { jsonLd.push(JSON.parse(sc.textContent || '{}')); } catch { jsonLd.push({ __invalid: true }); }
  }

  const landmarks = {
    header: Boolean(document.querySelector('header, [role="banner"]')),
    nav: Boolean(document.querySelector('nav, [role="navigation"]')),
    main: Boolean(document.querySelector('main, [role="main"]')),
    footer: Boolean(document.querySelector('footer, [role="contentinfo"]')),
  };
  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(isVisible);
  const h1Els = headings.filter((h) => h.tagName === 'H1');
  const h1Text = (h1Els[0]?.innerText || '').replace(/\s+/g, ' ').trim();
  const headingSkips = [];
  let prevLvl = 0;
  for (const h of headings) {
    const lvl = Number(h.tagName[1]);
    if (prevLvl > 0 && lvl > prevLvl + 1) headingSkips.push(`h${prevLvl}->h${lvl}`);
    prevLvl = lvl;
  }

  const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
  const bodyLower = bodyText.toLowerCase();

  // --- UX / CRO ---
  const h1InFold = h1Els.some((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= -10 && r.top < vh * 0.92 && r.bottom > 0;
  });
  const ctaPattern = /(reserv|clase|tarifa|horario|empezar|probar|compr|inscrib|apunt|bono|oferta|contact|descubr|ver )/i;
  const primaryCtas = [];
  for (const el of document.querySelectorAll('a[href], button')) {
    if (!isVisible(el)) continue;
    const txt = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (!txt || txt.length > 50 || !ctaPattern.test(txt)) continue;
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && r.top < vh && r.bottom <= vh + 20) {
      // Comprobar que no esté oculto bajo sticky header/overlay
      const midX = Math.max(1, Math.min(vw - 1, r.left + r.width / 2));
      const midY = Math.max(1, Math.min(vh - 1, r.top + r.height / 2));
      const topEl = document.elementFromPoint(midX, midY);
      const occluded = topEl && !el.contains(topEl) && !topEl.contains(el);
      primaryCtas.push({ text: txt, selector: cssSel(el), occluded: Boolean(occluded) });
    }
  }

  // Dead clicks: cursor pointer sin semántica ni handler interactivo
  const deadClickCandidates = [];
  for (const el of document.querySelectorAll('div, span, p, li, section, article')) {
    if (!isVisible(el)) continue;
    const s = getComputedStyle(el);
    if (s.cursor !== 'pointer') continue;
    if (el.closest('a, button, label, select, [role="button"], [role="link"], [role="tab"], [onclick]')) continue;
    if (el.hasAttribute('onclick') || el.hasAttribute('role') || el.hasAttribute('tabindex')) continue;
    const txt = (el.innerText || '').trim().slice(0, 36);
    if (!txt) continue;
    deadClickCandidates.push({ selector: cssSel(el), text: txt });
    if (deadClickCandidates.length >= 6) break;
  }

  // Enlaces de ancla #id rotos
  const brokenAnchors = [];
  for (const a of document.querySelectorAll('a[href^="#"]')) {
    const href = a.getAttribute('href') || '';
    if (href === '#' || href.length < 2) continue;
    const id = decodeURIComponent(href.slice(1));
    if (id && !document.getElementById(id) && !document.querySelector(`[name="${CSS.escape(id)}"]`)) {
      brokenAnchors.push({ href, selector: cssSel(a) });
    }
  }

  // Rutas de conversión en 1 clic
  const convLinks = {
    clases: Boolean(document.querySelector('a[href*="clases.html"], button[onclick*="clases.html"]')),
    tarifas: Boolean(document.querySelector('a[href*="tarifas.html"], button[onclick*="tarifas.html"]')),
    profile: Boolean(document.querySelector('a[href*="profile.html"], button[onclick*="profile.html"]')),
  };

  // Calidad de formulario auth en profile.html
  let authForm = null;
  if (isProfile) {
    const email = document.querySelector('input[type="email"]');
    const pass = document.querySelector('input[type="password"]');
    const submit = document.querySelector('button[type="submit"], input[type="submit"]');
    authForm = {
      hasEmail: Boolean(email),
      hasPassword: Boolean(pass),
      hasSubmit: Boolean(submit),
      emailAutocomplete: Boolean(email?.getAttribute('autocomplete')),
      passwordAutocomplete: Boolean(pass?.getAttribute('autocomplete')),
    };
  }

  // --- Visual / Marca / Copy ---
  const loadedFonts = [];
  const erroredFonts = [];
  if (document.fonts) {
    for (const f of document.fonts) {
      const fam = String(f.family || '').replace(/["']/g, '');
      if (f.status === 'loaded' && !loadedFonts.includes(fam)) loadedFonts.push(fam);
      if (f.status === 'error' && !erroredFonts.includes(fam)) erroredFonts.push(fam);
    }
  }
  const usedFamilies = new Set();
  for (const el of document.querySelectorAll('h1, h2, h3, p, button, a, nav')) {
    if (!isVisible(el)) continue;
    const firstFam = (getComputedStyle(el).fontFamily || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();
    if (firstFam) usedFamilies.add(firstFam);
  }

  const overflowPx = Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth);

  const truncatedEls = [];
  for (const el of document.querySelectorAll('button, h1, h2, h3, nav a')) {
    if (!isVisible(el)) continue;
    const s = getComputedStyle(el);
    if (s.overflowX === 'hidden' && s.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 6 && el.clientWidth > 30) {
      truncatedEls.push({ selector: cssSel(el), text: (el.innerText || '').trim().slice(0, 32) });
      if (truncatedEls.length >= 6) break;
    }
  }

  // Colisiones entre botones/enlaces hermanos visibles en header/nav
  const overlaps = [];
  const navControls = [...document.querySelectorAll('header a, header button, nav a, nav button')].filter(isVisible).slice(0, 25);
  for (let i = 0; i < navControls.length; i++) {
    for (let j = i + 1; j < navControls.length; j++) {
      const a = navControls[i];
      const b = navControls[j];
      if (a.contains(b) || b.contains(a)) continue;
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      const overlapW = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const overlapH = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (overlapW > 4 && overlapH > 4) {
        overlaps.push({ a: cssSel(a), b: cssSel(b), area: Math.round(overlapW * overlapH) });
        if (overlaps.length >= 4) break;
      }
    }
    if (overlaps.length >= 4) break;
  }

  // Confianza y copy
  const legalLinks = {
    aviso: Boolean(document.querySelector('a[href*="aviso-legal"], button[onclick*="aviso-legal"]')),
    privacidad: Boolean(document.querySelector('a[href*="politica-privacidad"], button[onclick*="politica-privacidad"]')),
  };
  const hasContact = /(tel:|mailto:|wa\.me|whatsapp|\+34|@\w+\.\w+)/i.test(document.body?.innerHTML || '');
  const hasPrices = /€|\beur\b/i.test(bodyText);
  const teacherCards = isMaestros ? document.querySelectorAll('.teacher-card__trigger, article, .maestro-card').length : null;
  const placeholderHits = [];
  for (const [label, rx] of [
    ['lorem ipsum', /\blorem ipsum\b/i],
    ['token undefined/NaN', /\b(undefined|NaN)\b/],
    ['clave i18n cruda', /\b(hero_|nav_|rate_|common_|footer_)[a-z_]+\b/],
  ]) {
    if (rx.test(bodyText)) placeholderHits.push(label);
  }
  const wallOfText = [];
  if (vw <= 500) {
    for (const p of document.querySelectorAll('p')) {
      if (!isVisible(p)) continue;
      const len = (p.innerText || '').trim().length;
      if (len > 550) wallOfText.push({ selector: cssSel(p), len });
    }
  }

  // --- Seguridad runtime (Mixed Content, CDN sin versión, target=_blank) ---
  const mixedContent = [];
  if (expectedHttps) {
    for (const el of document.querySelectorAll('[src^="http://"], link[rel="stylesheet"][href^="http://"]')) {
      const url = el.getAttribute('src') || el.getAttribute('href') || '';
      if (url.startsWith('http://')) mixedContent.push({ tag: el.tagName.toLowerCase(), url: url.slice(0, 120), selector: cssSel(el) });
    }
  }
  const unpinnedCdns = [];
  for (const s of document.querySelectorAll('script[src]')) {
    const src = s.getAttribute('src') || '';
    try {
      const u = new URL(src, expectedOrigin);
      if (u.hostname === 'unpkg.com' && !/^\/(?:@[^/]+\/[^/@]+|[^/@]+)@[^/]+/.test(u.pathname)) {
        unpinnedCdns.push(src);
      } else if (u.hostname === 'cdn.jsdelivr.net' && u.pathname.startsWith('/npm/') && !/^\/npm\/(?:@[^/]+\/[^/@]+|[^/@]+)@[^/]+/.test(u.pathname)) {
        unpinnedCdns.push(src);
      } else if (/@latest\b/i.test(src)) {
        unpinnedCdns.push(src);
      }
    } catch {}
  }
  const unsafeBlankLinks = [...document.querySelectorAll('a[target="_blank"]')].filter((a) => {
    const rel = (a.getAttribute('rel') || '').toLowerCase();
    return !rel.includes('noopener') && !rel.includes('noreferrer');
  }).length;

  return {
    cwv: {
      lcp: cwv.lcp,
      lcpElement: cwv.lcpElement,
      cls: Math.round((cwv.cls || 0) * 1000) / 1000,
      fcp: cwv.fcp,
      tbt: cwv.tbt,
      longTasks: cwv.longTasks,
      ttfb,
      dcl,
      loadMs,
      domNodes,
      blockingHeadScripts,
      blockingHeadStyles,
    },
    imgStats,
    a11yExtra: {
      target24Count: target24.length,
      target24Sample: target24.slice(0, 5),
      target44Count: target44.length,
      hasReducedMotion,
    },
    meta: { title, description: metaDesc, canonical, lang, og, twitterCard },
    seo: {
      jsonLd,
      landmarks,
      h1Count: h1Els.length,
      h1Text,
      headingSkips,
      bodySample: bodyLower.slice(0, 4000),
      bodyLength: bodyText.length,
    },
    ux: {
      h1Text,
      h1InFold,
      primaryCtas: primaryCtas.slice(0, 8),
      visibleUnoccludedCta: primaryCtas.some((c) => !c.occluded),
      deadClickCandidates,
      brokenAnchors: brokenAnchors.slice(0, 5),
      convLinks,
      authForm,
    },
    visual: {
      loadedFonts,
      erroredFonts,
      usedFamilies: [...usedFamilies],
      overflowPx,
      truncatedEls,
      overlaps,
      legalLinks,
      hasContact,
      hasPrices,
      teacherCards,
      placeholderHits,
      wallOfText: wallOfText.slice(0, 4),
    },
    security: {
      mixedContent: mixedContent.slice(0, 5),
      unpinnedCdns: unpinnedCdns.slice(0, 5),
      unsafeBlankLinks,
    },
  };
};

// Inyecta un overlay temporal numerado (#1, #2...) para evidencia visual anotada.
async function captureAnnotated(page, findingsForShot, outputPath) {
  const usable = findingsForShot.filter((f) => f.selector).slice(0, 6);
  if (!usable.length) return false;
  const annotatedCount = await page.evaluate((items) => {
    const old = document.getElementById('gy-audit-overlay-root');
    if (old) old.remove();
    const root = document.createElement('div');
    root.id = 'gy-audit-overlay-root';
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;font-family:sans-serif;';
    const legend = [];
    let num = 0;
    for (const it of items) {
      let el = null;
      try { el = document.querySelector(it.selector); } catch { continue; }
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0 || r.bottom < 0 || r.top > window.innerHeight) continue;
      num++;
      const color = it.priority === 'P1' ? '#C62828' : it.priority === 'P2' ? '#D97706' : '#8C6D46';
      const box = document.createElement('div');
      box.style.cssText = `position:fixed;left:${Math.max(1, r.left)}px;top:${Math.max(1, r.top)}px;width:${Math.max(18, r.width)}px;height:${Math.max(18, r.height)}px;border:2.5px solid ${color};border-radius:6px;background:${color}18;box-sizing:border-box;`;
      const badge = document.createElement('span');
      badge.textContent = `#${num}`;
      badge.style.cssText = `position:absolute;top:-10px;left:-2px;background:${color};color:#fff;font-size:10px;font-weight:700;padding:1px 5px;border-radius:4px;line-height:1.2;`;
      box.appendChild(badge);
      root.appendChild(box);
      legend.push(`#${num} ${it.priority}: ${String(it.title).slice(0, 34)}`);
    }
    if (num > 0) {
      const boxL = document.createElement('div');
      boxL.style.cssText = 'position:fixed;top:8px;right:8px;max-width:260px;background:rgba(44,42,41,0.92);color:#FAF7F2;padding:7px 9px;border-radius:8px;font-size:10px;line-height:1.35;';
      boxL.textContent = legend.join(' | ');
      root.appendChild(boxL);
      document.body.appendChild(root);
    }
    return num;
  }, usable).catch(() => 0);

  if (annotatedCount > 0) {
    await page.screenshot({ path: outputPath }).catch(() => {});
  }
  await page.evaluate(() => {
    const old = document.getElementById('gy-audit-overlay-root');
    if (old) old.remove();
  }).catch(() => {});
  return annotatedCount > 0;
}

// Consulta opcional a Google PageSpeed Insights v5 (CrUX + Lighthouse móvil).
async function fetchPsi(url, log) {
  const apiKey = process.env.PSI_API_KEY || '';
  const params = new URLSearchParams({
    url,
    strategy: 'mobile',
  });
  for (const cat of ['performance', 'accessibility', 'seo', 'best-practices']) {
    params.append('category', cat);
  }
  if (apiKey) params.set('key', apiKey);
  const endpoint = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${params.toString()}`;
  log(`  🌐 Consultando PageSpeed Insights / CrUX para ${url}...`);
  const res = await fetchRaw(endpoint, 22000);
  if (!res.ok || res.status !== 200) {
    return {
      available: false,
      reason: res.status === 429
        ? 'Límite de cuota pública de PSI alcanzado (define PSI_API_KEY para cuota ampliada).'
        : `No disponible (${res.ok ? `HTTP ${res.status}` : res.error}).`,
    };
  }
  try {
    const json = JSON.parse(res.text);
    const cats = json.lighthouseResult?.categories || {};
    const score100 = (c) => (typeof c?.score === 'number' ? Math.round(c.score * 100) : null);
    const cruxRaw = json.loadingExperience?.metrics || {};
    const pct = (m) => (m?.percentile != null ? `${m.percentile}${m.category ? ` (${m.category})` : ''}` : null);
    return {
      available: true,
      lighthouse: {
        performance: score100(cats.performance),
        accessibility: score100(cats.accessibility),
        seo: score100(cats.seo),
        bestPractices: score100(cats['best-practices']),
      },
      crux: {
        overall: json.loadingExperience?.overall_category || null,
        lcp: pct(cruxRaw.LARGEST_CONTENTFUL_PAINT_MS),
        inp: pct(cruxRaw.INTERACTION_TO_NEXT_PAINT),
        cls: cruxRaw.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile != null
          ? `${(cruxRaw.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100).toFixed(2)} (${cruxRaw.CUMULATIVE_LAYOUT_SHIFT_SCORE.category || ''})`
          : null,
      },
    };
  } catch (err) {
    return { available: false, reason: `Respuesta PSI inválida (${err.message}).` };
  }
}

function scanSecretsInText(text) {
  const hits = [];
  const rules = [
    ['Stripe live secret', /\bsk_live_[A-Za-z0-9]{16,}\b/],
    ['Supabase secret key', /\bsb_secret_[A-Za-z0-9_-]{16,}\b/],
    ['Resend API key', /\bre_[A-Za-z0-9]{20,}\b/],
    ['GitHub token', /\bghp_[A-Za-z0-9]{20,}\b/],
    ['Supabase service_role literal', /service_role['"]?\s*[:=]\s*['"][A-Za-z0-9._-]{24,}/i],
  ];
  for (const [label, rx] of rules) {
    if (rx.test(text)) hits.push(label);
  }
  return hits;
}

function extractMetaFromHtml(html) {
  const getAttr = (tag, attr) => {
    const mDouble = tag.match(new RegExp(`\\b${attr}="([^"]*)"`, 'i'));
    if (mDouble) return mDouble[1];
    const mSingle = tag.match(new RegExp(`\\b${attr}='([^']*)'`, 'i'));
    return mSingle ? mSingle[1] : '';
  };
  let cspMeta = '';
  let referrerMeta = '';
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!cspMeta && /http-equiv=["']Content-Security-Policy["']/i.test(tag)) {
      cspMeta = getAttr(tag, 'content');
    }
    if (!referrerMeta && /name=["']referrer["']/i.test(tag)) {
      referrerMeta = getAttr(tag, 'content');
    }
  }
  return { cspMeta, referrerMeta };
}

function extractEntityFromJsonLd(jsonLdList) {
  let brand = 'GEN Yoga';
  let locality = '';
  for (const item of jsonLdList || []) {
    if (!item || typeof item !== 'object') continue;
    if (item.name && typeof item.name === 'string') brand = item.name;
    const addr = item.address;
    if (addr && typeof addr === 'object' && addr.addressLocality) {
      locality = String(addr.addressLocality);
    }
  }
  return { brand, locality };
}

function buildPillarScores(findings) {
  const penaltyWeight = { P1: 18, P2: 8, P3: 3 };
  const pillars = {};
  for (const key of PILLAR_KEYS) {
    const items = findings.filter((f) => f.pillar === key);
    // Deduplicación decreciente por código: la 1ª aparición aplica 100%,
    // repeticiones del mismo patrón en otras páginas aplican 25% (máx. 2× el peso base por regla).
    const byCode = new Map();
    for (const it of items) {
      const c = it.code || it.title;
      const w = penaltyWeight[it.priority] || 4;
      const prev = byCode.get(c) || { base: w, total: 0 };
      prev.base = Math.max(prev.base, w);
      prev.total = prev.total === 0 ? w : Math.min(prev.base * 2, prev.total + w * 0.25);
      byCode.set(c, prev);
    }
    const penalty = [...byCode.values()].reduce((acc, v) => acc + v.total, 0);
    const score = clampScore(100 - Math.min(92, penalty));
    pillars[key] = {
      label: PILLAR_META[key].label,
      score,
      grade: gradeOf(score),
      count: items.length,
      p1: items.filter((i) => i.priority === 'P1').length,
      p2: items.filter((i) => i.priority === 'P2').length,
      p3: items.filter((i) => i.priority === 'P3').length,
    };
  }
  const weights = {
    cwv: 0.20,
    'a11y-axe': 0.18,
    'seo-aeo': 0.16,
    'ux-cro': 0.18,
    'visual-brand': 0.14,
    'security-posture': 0.14,
  };
  const overallScore = clampScore(
    PILLAR_KEYS.reduce((sum, k) => sum + pillars[k].score * weights[k], 0)
  );
  return { pillars, overallScore, grade: gradeOf(overallScore) };
}

/**
 * Ejecuta la Auditoría Web 360° completa.
 */
export async function runAudit360({
  browser,
  base = 'https://genyoga.studio',
  isCert = false,
  artifactsDir = path.resolve(process.cwd(), 'nightly-reports'),
  includePsi = false,
  includeAiReview = false,
  quick = false,
  log = console.log,
} = {}) {
  const t0 = Date.now();
  const BASE = String(base).replace(/\/+$/, '');
  const parsedBase = new URL(BASE);
  const origin = parsedBase.origin;
  const isHttps = parsedBase.protocol === 'https:';
  const env = isCert ? 'certificacion' : 'produccion';
  const prefix = isCert ? 'audit-360-cert' : 'audit-360';
  const date = new Date().toISOString().slice(0, 10);
  const imgDir = path.join(artifactsDir, 'img');
  mkdirSync(artifactsDir, { recursive: true });
  mkdirSync(imgDir, { recursive: true });

  const axePath = resolveAxePath();
  const pagesToAudit = quick ? QUICK_PAGES : FULL_PAGES;
  const findings = [];
  const pagesData = [];
  const cwvSummary = [];
  const screenshots = [];
  const seenTitles = new Map();
  const seenDescs = new Map();
  let detectedEntity = { brand: 'GEN Yoga', locality: '' };
  let ownsBrowser = false;

  const pushFinding = (f) => {
    const item = {
      pillar: f.pillar,
      code: f.code,
      priority: f.priority || 'P2',
      severity: f.severity || (f.priority === 'P1' ? 'high' : f.priority === 'P2' ? 'medium' : 'low'),
      title: f.title,
      detail: String(f.detail || '').slice(0, 420),
      page: f.page || '/',
      viewport: f.viewport || 'ambos',
      selector: f.selector || '',
      files: f.files || fileHintForPage(f.page || '/'),
      fix: f.fix || '',
      autoApplicable: f.autoApplicable !== false,
      blocking: Boolean(f.blocking),
    };
    item.signature = findingSignature(item);
    findings.push(item);
  };

  if (!browser) {
    const { chromium } = await import('playwright-core');
    browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
    ownsBrowser = true;
  }

  log(`\n🧭 Auditoría Web 360° → ${BASE} (${quick ? 'modo rápido' : 'completo'}, ${pagesToAudit.length} páginas)`);
  if (!axePath) {
    log('  ⚠️ axe-core no encontrado en node_modules; el pilar WCAG correrá solo chequeos nativos.');
  }

  // ---------------------------------------------------------------- Seguridad de cabeceras y HTML crudo
  const homeRaw = await fetchRaw(`${BASE}/`);
  const homeMeta = extractMetaFromHtml(homeRaw.text);
  const cspHeader = homeRaw.headers['content-security-policy'] || '';
  const effectiveCsp = cspHeader || homeMeta.cspMeta;
  const effectiveReferrer = homeRaw.headers['referrer-policy'] || homeMeta.referrerMeta;

  if (!effectiveCsp) {
    pushFinding({
      pillar: 'security-posture', code: 'sec-no-csp', priority: 'P1',
      title: 'Sin política Content-Security-Policy (CSP)',
      detail: 'No se detectó CSP ni en cabeceras HTTP ni en etiqueta <meta>.',
      page: '/', fix: 'Añadir <meta http-equiv="Content-Security-Policy"> restrictiva en las páginas HTML.',
    });
  } else {
    if (!/object-src\s+'none'/i.test(effectiveCsp)) {
      pushFinding({
        pillar: 'security-posture', code: 'sec-csp-object', priority: 'P2',
        title: "CSP sin object-src 'none'",
        detail: "Falta la directiva object-src 'none' para bloquear plugins heredados.",
        page: '/', fix: "Añadir object-src 'none' en la CSP.",
      });
    }
    if (!/base-uri\s+/i.test(effectiveCsp)) {
      pushFinding({
        pillar: 'security-posture', code: 'sec-csp-base', priority: 'P2',
        title: 'CSP sin base-uri',
        detail: 'Falta base-uri en la CSP (previene secuestro de URLs relativas).',
        page: '/', fix: "Añadir base-uri 'self' en la CSP.",
      });
    }
    if (/unsafe-eval/i.test(effectiveCsp)) {
      pushFinding({
        pillar: 'security-posture', code: 'sec-csp-eval', priority: 'P2',
        title: "CSP permite 'unsafe-eval'",
        detail: "La política contiene 'unsafe-eval', debilitando la protección XSS.",
        page: '/', fix: "Eliminar 'unsafe-eval' de script-src si no es imprescindible.",
      });
    }
    if (/script-src[^;]*\s\*(?:\s|;|$)/i.test(effectiveCsp)) {
      pushFinding({
        pillar: 'security-posture', code: 'sec-csp-wildcard', priority: 'P1',
        title: 'CSP con comodín script-src *',
        detail: 'Permite ejecutar scripts de cualquier origen.',
        page: '/', fix: 'Sustituir * por dominios concretos permitidos.',
      });
    }
  }

  if (!effectiveReferrer) {
    pushFinding({
      pillar: 'security-posture', code: 'sec-no-referrer', priority: 'P3',
      title: 'Sin política Referrer-Policy',
      detail: 'No se encontró cabecera ni <meta name="referrer">.',
      page: '/', fix: 'Añadir <meta name="referrer" content="strict-origin-when-cross-origin" />.',
    });
  }
  if (!isHttps && !isCert) {
    pushFinding({
      pillar: 'security-posture', code: 'sec-no-https', priority: 'P1', blocking: true,
      title: 'Sitio servido sin HTTPS',
      detail: `La URL base ${BASE} no usa HTTPS.`,
      page: '/', fix: 'Forzar HTTPS en GitHub Pages / DNS.', autoApplicable: false,
    });
  }
  if (isHttps && !isCert && !homeRaw.headers['strict-transport-security']) {
    pushFinding({
      pillar: 'security-posture', code: 'sec-hsts', priority: 'P3',
      title: 'Cabecera HSTS no observada en la respuesta',
      detail: 'Gestionada por el proveedor de hosting/CDN (GitHub Pages/Cloudflare).',
      page: '/', files: ['CNAME'], fix: 'Revisar configuración HTTPS/HSTS en Cloudflare o proveedor DNS.',
      autoApplicable: false,
    });
  }
  if (!isCert && !homeRaw.headers['x-content-type-options']) {
    pushFinding({
      pillar: 'security-posture', code: 'sec-xcto', priority: 'P3',
      title: 'Cabecera X-Content-Type-Options ausente',
      detail: 'GitHub Pages no permite cabeceras HTTP arbitrarias; se requiere regla de Transform en Cloudflare si se desea añadir.',
      page: '/', files: ['.github/workflows/deploy-pages.yml'],
      fix: 'Opcional: añadir X-Content-Type-Options: nosniff mediante Cloudflare Transform Rules.',
      autoApplicable: false,
    });
  }
  if (!isCert && !homeRaw.headers['x-frame-options'] && !/frame-ancestors/i.test(effectiveCsp)) {
    pushFinding({
      pillar: 'security-posture', code: 'sec-xfo', priority: 'P3',
      title: 'Protección clickjacking (X-Frame-Options / frame-ancestors) no detectada',
      detail: 'La directiva frame-ancestors solo surte efecto vía cabecera HTTP (no en <meta>). Configurable en Cloudflare.',
      page: '/', files: ['.github/workflows/deploy-pages.yml'],
      fix: "Opcional: configurar X-Frame-Options: SAMEORIGIN o CSP frame-ancestors 'self' en Cloudflare.",
      autoApplicable: false,
    });
  }

  // Escaneo rápido de secretos en el HTML público de home
  for (const hit of scanSecretsInText(homeRaw.text)) {
    pushFinding({
      pillar: 'security-posture', code: 'sec-secret-leak', priority: 'P1', blocking: true,
      title: `Posible secreto expuesto: ${hit}`,
      detail: `Se detectó un patrón compatible con "${hit}" en el HTML público de la home.`,
      page: '/', fix: 'Eliminar y rotar inmediatamente la credencial expuesta.',
    });
  }

  // Verificación informativa de /llms.txt (AEO / AI crawlers)
  const llmsRes = await fetchRaw(`${BASE}/llms.txt`, 8000);
  if (!llmsRes.ok || llmsRes.status !== 200 || llmsRes.text.trim().length < 40) {
    pushFinding({
      pillar: 'seo-aeo', code: 'aeo-llms-txt', priority: 'P3',
      title: 'Archivo /llms.txt ausente',
      detail: 'Añadir /llms.txt facilita que buscadores de IA entiendan servicios, ubicación, horarios y tarifas de forma directa.',
      page: '/', files: ['llms.txt', '.github/workflows/deploy-pages.yml'],
      fix: 'Crear llms.txt conciso con resumen del estudio, servicios, precios, ubicación y enlaces principales.',
    });
  }

  // ---------------------------------------------------------------- Auditoría por página y viewport
  const runPageViewport = async (pagePath, vpName, vpConfig) => {
    const ctx = await browser.newContext({
      viewport: { width: vpConfig.width, height: vpConfig.height },
      isMobile: Boolean(vpConfig.isMobile),
      hasTouch: Boolean(vpConfig.hasTouch),
      bypassCSP: true,
      locale: 'es-ES',
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    await page.addInitScript(CWV_INIT_SCRIPT);

    let totalBytes = 0;
    const byType = { js: 0, css: 0, img: 0, font: 0, other: 0 };
    const jsErrors = [];
    const mixedReq = [];

    page.on('pageerror', (e) => jsErrors.push(String(e.message).slice(0, 180)));
    page.on('response', async (res) => {
      try {
        const u = res.url();
        if (isHttps && u.startsWith('http://')) mixedReq.push(u.slice(0, 120));
        const headers = res.headers();
        const cl = Number(headers['content-length'] || 0);
        const type = (headers['content-type'] || '').toLowerCase();
        const size = cl > 0 ? cl : 0;
        totalBytes += size;
        if (type.includes('javascript')) byType.js += size;
        else if (type.includes('css')) byType.css += size;
        else if (type.includes('image')) byType.img += size;
        else if (type.includes('font') || /\.woff2?/i.test(u)) byType.font += size;
        else byType.other += size;
      } catch {}
    });

    try {
      const fullUrl = `${BASE}${pagePath}`;
      log(`  · Auditando ${pagePath} [${vpName}]`);
      await page.goto(fullUrl, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
      await page.waitForTimeout(1600);
      if (pagePath === '/') await dismissWelcome(page);
      await page.evaluate(() => document.fonts?.ready).catch(() => {});
      await page.waitForTimeout(400);

      // Recolectar DOM/CWV/SEO/UX/Visual/Seguridad
      const dom = await page.evaluate(DOM_AUDIT_FN, {
        isLanding: pagePath === '/',
        isProfile: pagePath === '/profile.html',
        isTarifas: pagePath === '/tarifas.html' || pagePath === '/ofertas.html',
        isMaestros: pagePath === '/maestros.html',
        expectedOrigin: origin,
        expectedHttps: isHttps,
      });

      const totalKb = Math.round(totalBytes / 1024);
      const cwvRow = { page: pagePath, viewport: vpName, ...dom.cwv, totalKb, byType };
      cwvSummary.push(cwvRow);

      // --- Pilar 1: CWV ---
      if (dom.cwv.lcp != null) {
        if (dom.cwv.lcp > 4000) {
          pushFinding({
            pillar: 'cwv', code: 'cwv-lcp-poor', priority: 'P1',
            title: `LCP pobre (${(dom.cwv.lcp / 1000).toFixed(2)}s)`,
            detail: `El elemento principal (${dom.cwv.lcpElement || 'hero'}) tarda más de 4s en pintarse en ${vpName}.`,
            page: pagePath, viewport: vpName, selector: dom.cwv.lcpElement,
            fix: 'Optimizar peso/formato del elemento LCP, usar fetchpriority="high" y reducir JS/CSS bloqueante.',
          });
        } else if (dom.cwv.lcp > 2500) {
          pushFinding({
            pillar: 'cwv', code: 'cwv-lcp-warn', priority: 'P2',
            title: `LCP mejorable (${(dom.cwv.lcp / 1000).toFixed(2)}s)`,
            detail: `Supera el objetivo óptimo de 2.5s (${dom.cwv.lcpElement || 'hero'}).`,
            page: pagePath, viewport: vpName, selector: dom.cwv.lcpElement,
            fix: 'Precargar la imagen/fuente crítica del above-the-fold y diferir scripts no esenciales.',
          });
        }
      }
      if (dom.cwv.cls > 0.25) {
        pushFinding({
          pillar: 'cwv', code: 'cwv-cls-poor', priority: 'P1',
          title: `CLS alto (${dom.cwv.cls.toFixed(3)})`,
          detail: `Saltos visuales bruscos por encima de 0.25 en ${vpName}.`,
          page: pagePath, viewport: vpName,
          fix: 'Definir width/height o aspect-ratio en imágenes, fuentes y contenedores dinámicos.',
        });
      } else if (dom.cwv.cls > 0.1) {
        pushFinding({
          pillar: 'cwv', code: 'cwv-cls-warn', priority: 'P2',
          title: `CLS mejorable (${dom.cwv.cls.toFixed(3)})`,
          detail: `Desplazamiento acumulado superior a 0.1 en ${vpName}.`,
          page: pagePath, viewport: vpName,
          fix: 'Reservar espacio para banners, modales y bloques cargados desde Supabase.',
        });
      }
      if (dom.cwv.tbt > 600) {
        pushFinding({
          pillar: 'cwv', code: 'cwv-tbt-poor', priority: 'P2',
          title: `TBT elevado (${dom.cwv.tbt}ms)`,
          detail: `${dom.cwv.longTasks} tarea(s) larga(s) bloqueando el hilo principal en ${vpName}.`,
          page: pagePath, viewport: vpName,
          fix: 'Diferir scripts pesados y dividir inicializaciones largas al cargar.',
        });
      } else if (dom.cwv.tbt > 200) {
        pushFinding({
          pillar: 'cwv', code: 'cwv-tbt-warn', priority: 'P3',
          title: `TBT moderado (${dom.cwv.tbt}ms)`,
          detail: `Algo de bloqueo de CPU en ${vpName} (objetivo ≤200ms).`,
          page: pagePath, viewport: vpName,
          fix: 'Revisar scripts síncronos y cálculos de arranque.',
        });
      }
      if (dom.cwv.domNodes > 2200) {
        pushFinding({
          pillar: 'cwv', code: 'cwv-dom-large', priority: 'P3',
          title: `DOM muy grande (${dom.cwv.domNodes} nodos)`,
          detail: 'Un DOM extenso encarece el estilo y el reflow en móviles.',
          page: pagePath, viewport: vpName,
          fix: 'Evitar renderizar listas ocultas innecesarias o secciones duplicadas móvil/escritorio.',
        });
      }
      if (vpName === 'mobile' && dom.cwv.blockingHeadScripts > 2) {
        const scriptPrio = dom.cwv.fcp != null && dom.cwv.fcp <= 1800 ? 'P3' : 'P2';
        pushFinding({
          pillar: 'cwv', code: 'cwv-blocking-scripts', priority: scriptPrio,
          title: `${dom.cwv.blockingHeadScripts} scripts bloqueantes en <head>`,
          detail: `Scripts sin defer/async retrasan el primer pintado (FCP actual: ${dom.cwv.fcp ?? '?'}ms).`,
          page: pagePath, viewport: vpName,
          fix: 'Añadir defer o async a scripts que no sean imprescindibles antes de pintar.',
        });
      }
      if (vpName === 'mobile' && dom.imgStats.oversized.length > 0) {
        const sample = dom.imgStats.oversized[0];
        pushFinding({
          pillar: 'cwv', code: 'cwv-oversized-img', priority: 'P3',
          title: `${dom.imgStats.oversized.length} imagen(es) sobredimensionada(s)`,
          detail: `Ejemplo: ${sample.src} (natural ${sample.nat} vs renderizado ${sample.ren}).`,
          page: pagePath, viewport: vpName, selector: sample.selector,
          fix: 'Generar variantes responsive (srcset/sizes) en WebP ajustadas al tamaño móvil.',
        });
      }

      // --- Pilar 2: A11y con axe-core ---
      if (axePath && vpName === 'mobile') {
        try {
          await page.addScriptTag({ path: axePath });
          const axeRes = await page.evaluate(async () => {
            return await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
            });
          });
          for (const v of axeRes.violations || []) {
            const impact = v.impact || 'moderate';
            const priority = impact === 'critical' ? 'P1' : impact === 'serious' ? 'P2' : 'P3';
            const firstNode = v.nodes?.[0];
            const selector = Array.isArray(firstNode?.target) ? String(firstNode.target[0] || '') : '';
            const zoomCritical = v.id === 'meta-viewport' && /maximum-scale|user-scalable/i.test(v.description + (firstNode?.html || ''));
            pushFinding({
              pillar: 'a11y-axe',
              code: `axe-${v.id}`,
              priority,
              title: `WCAG [${v.id}] (${v.nodes?.length || 1} nodo${(v.nodes?.length || 1) === 1 ? '' : 's'})`,
              detail: `${v.help}. Impacto: ${impact}. Ref: ${v.helpUrl}`,
              page: pagePath,
              viewport: vpName,
              selector,
              fix: firstNode?.failureSummary ? firstNode.failureSummary.replace(/\s+/g, ' ').slice(0, 220) : v.help,
              blocking: zoomCritical,
            });
          }
        } catch (err) {
          pushFinding({
            pillar: 'a11y-axe', code: 'axe-exec-error', priority: 'P3',
            title: 'No se pudo ejecutar axe-core en esta página',
            detail: String(err?.message || err).slice(0, 180),
            page: pagePath, viewport: vpName,
            fix: 'Verificar carga del script axe-core en Playwright.',
          });
        }
      }
      if (vpName === 'mobile' && dom.a11yExtra.target24Count > 0) {
        const s = dom.a11yExtra.target24Sample[0];
        pushFinding({
          pillar: 'a11y-axe', code: 'wcag-target-24', priority: 'P2',
          title: `${dom.a11yExtra.target24Count} objetivo(s) táctil(es) <24px (WCAG 2.2 2.5.8)`,
          detail: `Ejemplo: ${s.selector} "${s.text}" (${s.w}×${s.h}px).`,
          page: pagePath, viewport: vpName, selector: s.selector,
          fix: 'Aumentar padding o área clicable mínima a 24×24px (ideal 44×44px en móvil).',
        });
      }
      if (pagePath === '/' && vpName === 'mobile' && !dom.a11yExtra.hasReducedMotion) {
        pushFinding({
          pillar: 'a11y-axe', code: 'wcag-reduced-motion', priority: 'P3',
          title: 'Sin regla CSS prefers-reduced-motion',
          detail: 'Las personas sensibles al movimiento agradecen que animaciones/transiciones respeten reduce.',
          page: pagePath, viewport: vpName, files: ['tailwind-input.css', 'tailwind-compiled.css'],
          fix: 'Añadir @media (prefers-reduced-motion: reduce) para desactivar animaciones no esenciales.',
        });
      }

      // --- Pilar 3: SEO & AEO (solo en móvil para no duplicar por viewport) ---
      if (vpName === 'mobile' && PUBLIC_SEO_PAGES.has(pagePath)) {
        if (!dom.meta.lang) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-lang', priority: 'P2',
            title: 'Falta atributo <html lang>',
            detail: 'Necesario para buscadores y lectores de pantalla.',
            page: pagePath, viewport: vpName,
            fix: 'Añadir lang="es" en <html>.',
          });
        }
        const tLen = dom.meta.title.length;
        if (tLen === 0 || tLen < 20 || tLen > 68) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-title-len', priority: tLen === 0 ? 'P1' : 'P3',
            title: tLen === 0 ? 'Falta <title>' : `Longitud de <title> mejorable (${tLen} chars)`,
            detail: `Título actual: "${dom.meta.title}". Rango óptimo: 30–60 caracteres.`,
            page: pagePath, viewport: vpName,
            fix: 'Ajustar <title> único y descriptivo entre 30 y 60 caracteres.',
          });
        }
        if (dom.meta.title) {
          if (seenTitles.has(dom.meta.title)) {
            pushFinding({
              pillar: 'seo-aeo', code: 'seo-title-dup', priority: 'P2',
              title: '<title> duplicado entre páginas',
              detail: `Comparte título "${dom.meta.title}" con ${seenTitles.get(dom.meta.title)}.`,
              page: pagePath, viewport: vpName,
              fix: 'Diferenciar el <title> de cada página para evitar canibalización SEO.',
            });
          } else {
            seenTitles.set(dom.meta.title, pagePath);
          }
        }
        const dLen = dom.meta.description.length;
        if (dLen === 0 || dLen < 70 || dLen > 170) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-desc-len', priority: dLen === 0 ? 'P2' : 'P3',
            title: dLen === 0 ? 'Falta meta description' : `Meta description fuera de rango (${dLen} chars)`,
            detail: `Recomendado entre 110 y 160 caracteres para buen CTR en SERP.`,
            page: pagePath, viewport: vpName,
            fix: 'Redactar meta description única con propuesta de valor y ubicación.',
          });
        }
        if (dom.meta.description) {
          if (seenDescs.has(dom.meta.description)) {
            pushFinding({
              pillar: 'seo-aeo', code: 'seo-desc-dup', priority: 'P2',
              title: 'Meta description duplicada',
              detail: `Idéntica a la de ${seenDescs.get(dom.meta.description)}.`,
              page: pagePath, viewport: vpName,
              fix: 'Escribir una meta description específica para esta sección.',
            });
          } else {
            seenDescs.set(dom.meta.description, pagePath);
          }
        }
        if (!dom.meta.canonical) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-canonical', priority: 'P2',
            title: 'Falta <link rel="canonical">',
            detail: 'Ayuda a consolidar señales SEO y evitar URLs duplicadas.',
            page: pagePath, viewport: vpName,
            fix: `Añadir <link rel="canonical" href="${BASE}${pagePath}" />.`,
          });
        } else {
          try {
            const cHost = new URL(dom.meta.canonical, BASE).host;
            if (!isCert && cHost !== parsedBase.host) {
              pushFinding({
                pillar: 'seo-aeo', code: 'seo-canonical-host', priority: 'P2',
                title: 'Canonical apunta a otro dominio',
                detail: `Canonical "${dom.meta.canonical}" ≠ host "${parsedBase.host}".`,
                page: pagePath, viewport: vpName,
                fix: 'Corregir href de canonical al dominio principal.',
              });
            }
          } catch {}
        }
        const missingOg = ['title', 'description', 'image', 'url'].filter((k) => !dom.meta.og[k]);
        if (missingOg.length) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-og-missing', priority: 'P3',
            title: `Metadatos Open Graph incompletos (${missingOg.join(', ')})`,
            detail: 'Afecta a la vista previa al compartir en WhatsApp, Instagram o redes.',
            page: pagePath, viewport: vpName,
            fix: 'Añadir las etiquetas og:* que faltan.',
          });
        }
        if (!dom.meta.twitterCard) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-twitter-card', priority: 'P3',
            title: 'Falta twitter:card',
            detail: 'Mejora las vistas previas en X/redes compatibles.',
            page: pagePath, viewport: vpName,
            fix: 'Añadir <meta name="twitter:card" content="summary_large_image" />.',
          });
        }
        if (dom.seo.h1Count !== 1) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-h1-count', priority: 'P2',
            title: dom.seo.h1Count === 0 ? 'Sin H1 visible' : `${dom.seo.h1Count} encabezados H1 visibles`,
            detail: 'Se recomienda un único H1 claro por página para SEO y AEO.',
            page: pagePath, viewport: vpName,
            fix: 'Mantener un solo <h1> principal y usar <h2>/<h3> para subsecciones.',
          });
        }
        if (dom.seo.headingSkips.length) {
          pushFinding({
            pillar: 'seo-aeo', code: 'seo-heading-skip', priority: 'P3',
            title: `Saltos en jerarquía de encabezados (${dom.seo.headingSkips.slice(0, 3).join(', ')})`,
            detail: 'Dificulta la lectura estructurada por buscadores, IA y lectores de pantalla.',
            page: pagePath, viewport: vpName,
            fix: 'Ordenar encabezados secuencialmente sin saltar niveles.',
          });
        }
        const missingLandmarks = Object.entries(dom.seo.landmarks).filter(([, ok]) => !ok).map(([k]) => `<${k}>`);
        if (missingLandmarks.length) {
          pushFinding({
            pillar: 'seo-aeo', code: 'aeo-landmarks', priority: 'P3',
            title: `Landmarks semánticos ausentes: ${missingLandmarks.join(', ')}`,
            detail: 'Los buscadores e IA usan landmarks semánticos para segmentar contenido principal vs navegación.',
            page: pagePath, viewport: vpName,
            fix: 'Envolver contenido principal con <main> y cabecera/pie con <header>/<footer>.',
          });
        }
        if (pagePath === '/') {
          const validLd = dom.seo.jsonLd.filter((x) => x && !x.__invalid && x['@context'] && x['@type']);
          if (!validLd.length) {
            pushFinding({
              pillar: 'seo-aeo', code: 'seo-jsonld-missing', priority: 'P2',
              title: 'Landing sin datos estructurados Schema.org (JSON-LD)',
              detail: 'Se pierden rich results y comprensión de entidad por Google e IA.',
              page: pagePath, viewport: vpName,
              fix: 'Añadir bloque JSON-LD válido de tipo HealthClub / LocalBusiness.',
            });
          } else {
            detectedEntity = extractEntityFromJsonLd(validLd);
            const first = validLd[0];
            const missingLd = ['address', 'telephone', 'openingHoursSpecification', 'priceRange']
              .filter((k) => !first[k] && !(k === 'openingHoursSpecification' && first.openingHours));
            if (missingLd.length) {
              pushFinding({
                pillar: 'seo-aeo', code: 'aeo-jsonld-depth', priority: 'P3',
                title: `JSON-LD podría ampliarse (${missingLd.join(', ')})`,
                detail: 'Completar horario y rango de precios refuerza respuestas en búsquedas locales e IA.',
                page: pagePath, viewport: vpName,
                fix: `Añadir ${missingLd.join(', ')} al objeto JSON-LD principal.`,
              });
            }
            // Claridad de entidad en texto renderizado (extraída dinámicamente)
            const brandOk = dom.seo.bodySample.includes(detectedEntity.brand.toLowerCase());
            const cityOk = !detectedEntity.locality || dom.seo.bodySample.includes(detectedEntity.locality.toLowerCase());
            if (!brandOk || !cityOk) {
              pushFinding({
                pillar: 'seo-aeo', code: 'aeo-entity-clarity', priority: 'P3',
                title: 'Señal de entidad local mejorable en texto visible',
                detail: `En los primeros párrafos visibles: marca=${brandOk}, ciudad(${detectedEntity.locality || 'n/a'})=${cityOk}.`,
                page: pagePath, viewport: vpName,
                fix: 'Mencionar nombre de marca y ciudad en el primer bloque textual visible.',
              });
            }
          }
        }
      }

      // --- Pilar 4: UX & CRO ---
      if (PUBLIC_SEO_PAGES.has(pagePath) && VISUAL_KEY_PAGES.has(pagePath)) {
        if (!dom.ux.h1InFold) {
          pushFinding({
            pillar: 'ux-cro', code: 'ux-h1-below-fold', priority: 'P2',
            title: 'Titular principal fuera del primer viewport',
            detail: `El <h1> no es visible sin hacer scroll en ${vpName}.`,
            page: pagePath, viewport: vpName,
            fix: 'Ajustar espaciado superior del hero para mostrar titular y contexto above-the-fold.',
          });
        }
        if (!dom.ux.visibleUnoccludedCta) {
          pushFinding({
            pillar: 'ux-cro', code: 'cro-no-cta-fold', priority: 'P2',
            title: 'Sin CTA primario claro en el primer pantallazo',
            detail: `No se encontró botón/enlace accionable visible y sin solapar above-the-fold en ${vpName}.`,
            page: pagePath, viewport: vpName,
            fix: 'Colocar un botón principal visible (ej. "Ver horario" o "Reservar clase") en el hero.',
          });
        }
      }
      if (vpName === 'mobile') {
        if (dom.ux.deadClickCandidates.length > 0) {
          const sample = dom.ux.deadClickCandidates[0];
          pushFinding({
            pillar: 'ux-cro', code: 'ux-dead-click', priority: 'P3',
            title: `${dom.ux.deadClickCandidates.length} posible(s) elemento(s) "dead click"`,
            detail: `Tiene cursor:pointer sin semántica de botón/enlace: ${sample.selector} ("${sample.text}").`,
            page: pagePath, viewport: vpName, selector: sample.selector,
            fix: 'Convertir en <button>/<a> o añadir role/tabindex/keyboard handler.',
          });
        }
        if (dom.ux.brokenAnchors.length > 0) {
          const sample = dom.ux.brokenAnchors[0];
          pushFinding({
            pillar: 'ux-cro', code: 'ux-broken-anchor', priority: 'P2',
            title: `${dom.ux.brokenAnchors.length} ancla(s) interna(s) #id rota(s)`,
            detail: `Enlace "${sample.href}" apunta a un id inexistente en ${pagePath}.`,
            page: pagePath, viewport: vpName, selector: sample.selector,
            fix: 'Corregir el href o añadir el atributo id correspondiente.',
          });
        }
        if (pagePath === '/profile.html' && dom.ux.authForm) {
          const af = dom.ux.authForm;
          if (!af.hasEmail || !af.hasPassword || !af.hasSubmit) {
            pushFinding({
              pillar: 'ux-cro', code: 'ux-auth-form', priority: 'P2',
              title: 'Formulario de acceso incompleto o no detectable',
              detail: `email=${af.hasEmail}, password=${af.hasPassword}, submit=${af.hasSubmit}.`,
              page: pagePath, viewport: vpName,
              fix: 'Asegurar campos email/password y botón submit semánticos visibles.',
            });
          } else if (!af.emailAutocomplete || !af.passwordAutocomplete) {
            pushFinding({
              pillar: 'ux-cro', code: 'ux-auth-autocomplete', priority: 'P3',
              title: 'Campos de acceso sin autocomplete',
              detail: 'Añadir autocomplete="email" / "current-password" agiliza el login con gestores de contraseñas en móvil.',
              page: pagePath, viewport: vpName,
              fix: 'Agregar atributos autocomplete adecuados a los inputs de acceso.',
            });
          }
        }
      }

      // --- Pilar 5: Visual, Marca & Confianza ---
      if (dom.visual.overflowPx > 2) {
        pushFinding({
          pillar: 'visual-brand', code: 'vis-overflow', priority: 'P2',
          title: `Desbordamiento horizontal (+${dom.visual.overflowPx}px)`,
          detail: `El contenido supera el ancho del viewport ${vpName}, generando scroll lateral incómodo.`,
          page: pagePath, viewport: vpName,
          fix: 'Revisar elementos con ancho fijo, tablas sin overflow-x-auto o imágenes grandes.',
        });
      }
      if (dom.visual.overlaps.length > 0) {
        const o = dom.visual.overlaps[0];
        pushFinding({
          pillar: 'visual-brand', code: 'vis-overlap', priority: 'P2',
          title: 'Solapamiento entre controles en cabecera/navegación',
          detail: `${o.a} y ${o.b} se solapan (${o.area}px²) en ${vpName}.`,
          page: pagePath, viewport: vpName, selector: o.a,
          fix: 'Ajustar gap, wrapping o breakpoints responsive de la barra de navegación.',
        });
      }
      if (dom.visual.truncatedEls.length > 0) {
        const t = dom.visual.truncatedEls[0];
        pushFinding({
          pillar: 'visual-brand', code: 'vis-truncation', priority: 'P3',
          title: `${dom.visual.truncatedEls.length} texto(s) cortado(s) sin elipsis`,
          detail: `Ejemplo: ${t.selector} ("${t.text}").`,
          page: pagePath, viewport: vpName, selector: t.selector,
          fix: 'Aumentar ancho/altura o permitir salto de línea limpio.',
        });
      }
      if (vpName === 'mobile') {
        if (dom.visual.erroredFonts.length > 0) {
          pushFinding({
            pillar: 'visual-brand', code: 'vis-font-error', priority: 'P2',
            title: `Fuente(s) con error de carga: ${dom.visual.erroredFonts.join(', ')}`,
            detail: 'Al fallar la fuente de marca el navegador recurre a tipografía del sistema.',
            page: pagePath, viewport: vpName,
            fix: 'Verificar URLs/rutas de @font-face y permisos CSP de font-src.',
          });
        }
        const hasMontserrat = dom.visual.loadedFonts.some((f) => /montserrat/i.test(f));
        if (pagePath === '/' && !hasMontserrat) {
          pushFinding({
            pillar: 'visual-brand', code: 'vis-brand-font', priority: 'P3',
            title: 'Tipografía de marca (Montserrat) no detectada como cargada',
            detail: `Fuentes cargadas: ${dom.visual.loadedFonts.join(', ') || 'ninguna'}.`,
            page: pagePath, viewport: vpName,
            fix: 'Comprobar que Montserrat se carga correctamente vía Google Fonts o local .woff2.',
          });
        }
        if (dom.visual.usedFamilies.length > 3) {
          pushFinding({
            pillar: 'visual-brand', code: 'vis-font-chaos', priority: 'P3',
            title: `Exceso de familias tipográficas (${dom.visual.usedFamilies.length})`,
            detail: `Detectadas: ${dom.visual.usedFamilies.join(', ')}.`,
            page: pagePath, viewport: vpName,
            fix: 'Consolidar la tipografía en un máximo de 2–3 familias coherentes.',
          });
        }
        if (dom.imgStats.broken.length > 0) {
          const b = dom.imgStats.broken[0];
          pushFinding({
            pillar: 'visual-brand', code: 'vis-broken-img', priority: 'P1',
            title: `${dom.imgStats.broken.length} imagen(es) rota(s)`,
            detail: `Ejemplo: ${b.src}`,
            page: pagePath, viewport: vpName, selector: b.selector,
            fix: 'Corregir ruta de la imagen o restaurar el archivo faltante.',
          });
        }
        if (dom.imgStats.distorted.length > 0) {
          const d = dom.imgStats.distorted[0];
          pushFinding({
            pillar: 'visual-brand', code: 'vis-distorted-img', priority: 'P3',
            title: `${dom.imgStats.distorted.length} imagen(es) con posible distorsión de aspecto`,
            detail: `Ejemplo: ${d.src} (diferencia de proporción ~${d.ratioDiff}%).`,
            page: pagePath, viewport: vpName, selector: d.selector,
            fix: 'Aplicar object-cover / object-contain o corregir dimensiones.',
          });
        }
        if (pagePath === '/' && (!dom.visual.legalLinks.aviso || !dom.visual.legalLinks.privacidad)) {
          pushFinding({
            pillar: 'visual-brand', code: 'trust-legal', priority: 'P2',
            title: 'Enlaces legales incompletos en la landing',
            detail: `aviso-legal=${dom.visual.legalLinks.aviso}, privacidad=${dom.visual.legalLinks.privacidad}.`,
            page: pagePath, viewport: vpName,
            fix: 'Mostrar ambos enlaces legales visibles en el footer.',
          });
        }
        if (pagePath === '/tarifas.html' && !dom.visual.hasPrices) {
          pushFinding({
            pillar: 'visual-brand', code: 'trust-prices', priority: 'P2',
            title: 'Precios no visibles en tarifas',
            detail: 'No se encontró símbolo € en el texto visible de tarifas.',
            page: pagePath, viewport: vpName,
            fix: 'Asegurar transparencia de precios en las tarjetas de tarifas.',
          });
        }
        if (dom.visual.placeholderHits.length > 0) {
          pushFinding({
            pillar: 'visual-brand', code: 'copy-placeholder', priority: 'P2',
            title: `Texto residual/placeholder detectado (${dom.visual.placeholderHits.join(', ')})`,
            detail: `Se encontraron marcadores impropios de producción en ${pagePath}.`,
            page: pagePath, viewport: vpName,
            fix: 'Sustituir claves o textos residuales por copy final en ES/EN.',
          });
        }
        if (dom.visual.wallOfText.length > 0) {
          pushFinding({
            pillar: 'visual-brand', code: 'copy-wall', priority: 'P3',
            title: `${dom.visual.wallOfText.length} párrafo(s) muy largo(s) en móvil (>550 chars)`,
            detail: 'Los bloques densos reducen escaneabilidad y retención en pantalla pequeña.',
            page: pagePath, viewport: vpName, selector: dom.visual.wallOfText[0].selector,
            fix: 'Dividir en párrafos cortos o viñetas con subtítulos claros.',
          });
        }
      }

      // --- Pilar 6: Seguridad runtime ---
      const allMixed = [...new Set([...mixedReq, ...dom.security.mixedContent.map((m) => m.url)])];
      if (allMixed.length > 0) {
        pushFinding({
          pillar: 'security-posture', code: 'sec-mixed-content', priority: 'P1', blocking: !isCert,
          title: `Mixed Content detectado (${allMixed.length} recurso(s) HTTP)`,
          detail: `Ejemplo: ${allMixed[0]}`,
          page: pagePath, viewport: vpName,
          fix: 'Cambiar todas las URLs http:// a https://.',
        });
      }
      if (vpName === 'mobile' && dom.security.unpinnedCdns.length > 0) {
        pushFinding({
          pillar: 'security-posture', code: 'sec-unpinned-cdn', priority: 'P2',
          title: 'Scripts CDN sin versión exacta fijada',
          detail: dom.security.unpinnedCdns.slice(0, 3).join(', '),
          page: pagePath, viewport: vpName,
          fix: 'Fijar versión semver exacta (ej. @2.49.1) en CDN externos.',
        });
      }
      if (vpName === 'mobile' && dom.security.unsafeBlankLinks > 0) {
        pushFinding({
          pillar: 'security-posture', code: 'sec-tabnabbing', priority: 'P3',
          title: `${dom.security.unsafeBlankLinks} enlace(s) target="_blank" sin rel="noopener"`,
          detail: 'Añadir rel="noopener noreferrer" evita riesgos de tabnabbing.',
          page: pagePath, viewport: vpName,
          fix: 'Agregar rel="noopener noreferrer" a los enlaces target="_blank".',
        });
      }
      if (jsErrors.length > 0) {
        pushFinding({
          pillar: 'ux-cro', code: 'runtime-js-error', priority: 'P1', blocking: true,
          title: `Error(es) JS en tiempo de ejecución (${jsErrors.length})`,
          detail: [...new Set(jsErrors)].slice(0, 2).join(' · '),
          page: pagePath, viewport: vpName,
          fix: 'Depurar la excepción en consola y añadir guarda defensiva.',
        });
      }

      // --- Capturas limpias + anotadas para páginas clave ---
      if (VISUAL_KEY_PAGES.has(pagePath)) {
        const slug = pageSlug(pagePath);
        const cleanFile = `audit360-${slug}-${vpName}.png`;
        await page.screenshot({ path: path.join(imgDir, cleanFile) }).catch(() => {});
        screenshots.push({
          page: pagePath,
          viewport: vpName,
          annotated: false,
          relPath: `img/${cleanFile}`,
          label: `${pagePath} · ${vpName} (limpia)`,
        });

        const pageVpFindings = findings.filter((f) => f.page === pagePath && f.viewport === vpName && f.selector);
        if (pageVpFindings.length > 0) {
          const annFile = `audit360-${slug}-${vpName}-annotated.png`;
          const didAnnotate = await captureAnnotated(page, pageVpFindings, path.join(imgDir, annFile));
          if (didAnnotate) {
            screenshots.push({
              page: pagePath,
              viewport: vpName,
              annotated: true,
              relPath: `img/${annFile}`,
              label: `${pagePath} · ${vpName} (anotada con hallazgos #)`,
            });
          }
        }
      }

      return { path: pagePath, viewport: vpName, ...dom };
    } finally {
      await ctx.close().catch(() => {});
    }
  };

  try {
    for (const p of pagesToAudit) {
      const mobileSnap = await runPageViewport(p, 'mobile', { width: 390, height: 844, isMobile: true, hasTouch: true });
      pagesData.push(mobileSnap);
      if (VISUAL_KEY_PAGES.has(p) || (!quick && p === '/profile.html')) {
        await runPageViewport(p, 'desktop', { width: 1440, height: 900, isMobile: false, hasTouch: false });
      }
    }
  } finally {
    if (ownsBrowser && browser) await browser.close().catch(() => {});
  }

  // Ordenar hallazgos por prioridad y pilar
  const prioRank = { P1: 0, P2: 1, P3: 2 };
  findings.sort((a, b) => (prioRank[a.priority] ?? 9) - (prioRank[b.priority] ?? 9) || a.pillar.localeCompare(b.pillar));

  // PageSpeed Insights / CrUX (opcional, solo en prod o cuando --psi)
  const psi = includePsi && !isCert
    ? await fetchPsi(`${BASE}/`, log)
    : { available: false, reason: isCert ? 'Omitido en certificación.' : 'No solicitado (usa --psi para consultar CrUX).' };

  const { pillars, overallScore, grade } = buildPillarScores(findings);

  const auditResult = {
    version: 1,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    env,
    isCert,
    base: BASE,
    quick,
    overallScore,
    grade,
    pillars,
    cwvSummary,
    psi,
    pages: pagesData.map((d) => ({
      path: d.path,
      meta: d.meta,
      seo: { h1Count: d.seo.h1Count, h1Text: d.seo.h1Text, entitySignals: detectedEntity },
      ux: { h1Text: d.ux.h1Text, primaryCtas: (d.ux.primaryCtas || []).map((c) => c.text), h1InFold: d.ux.h1InFold },
    })),
    screenshots,
    findings,
    aiReview: { enabled: false, reason: 'No solicitado (usa --ai para revisión cualitativa opcional).' },
  };

  // Crítico cualitativo IA opcional (BYOK)
  if (includeAiReview) {
    auditResult.aiReview = await runAiUxReview({ auditResult, log });
  }

  // Ledger de ciclo de vida
  const ledger = updateAuditLedger(auditResult, artifactsDir);
  auditResult.lifecycle = ledger.counts;
  auditResult.resolvedItems = ledger.resolvedItems;
  auditResult.totalRuns = ledger.totalRuns;

  // Guardar JSON antes de cargar histórico para incluir la corrida actual
  const jsonDated = `${prefix}-${date}.json`;
  const jsonLatest = `${prefix}-latest.json`;
  const mdDated = `${prefix}-${date}.md`;
  const htmlDated = isCert ? `auditoria-web-cert-${date}.html` : `auditoria-web-${date}.html`;
  const htmlLatest = isCert ? 'auditoria-web-cert-latest.html' : 'auditoria-web-latest.html';
  auditResult.artifacts = { jsonDated, jsonLatest, mdDated, htmlDated, htmlLatest };

  writeFileSync(path.join(artifactsDir, jsonDated), JSON.stringify(auditResult, null, 2));
  writeFileSync(path.join(artifactsDir, jsonLatest), JSON.stringify(auditResult, null, 2));

  const history = loadAuditHistory(artifactsDir, prefix, 14);
  const md = renderAuditMarkdown(auditResult, ledger, history);
  const html = renderAuditDashboardHtml(auditResult, ledger, history);
  writeFileSync(path.join(artifactsDir, mdDated), md);
  writeFileSync(path.join(artifactsDir, htmlDated), html);
  writeFileSync(path.join(artifactsDir, htmlLatest), html);

  // Construir array `checks` compatible con check-nightly-production.mjs
  const checks = [];
  for (const k of PILLAR_KEYS) {
    const p = pillars[k];
    const blockingFindings = findings.filter((f) => f.pillar === k && f.blocking);
    if (blockingFindings.length > 0) {
      for (const bf of blockingFindings) {
        checks.push({
          suite: k,
          name: bf.title,
          status: 'fail',
          detail: `${bf.page}: ${bf.detail}`,
          meta: { kind: k, code: bf.code, severity: 'high', actionable: false },
        });
      }
    } else if (p.count > 0) {
      checks.push({
        suite: k,
        name: `${p.label}: ${p.score}/100 (${p.count} hallazgo${p.count === 1 ? '' : 's'})`,
        status: 'warn',
        detail: `${p.p1} P1 · ${p.p2} P2 · ${p.p3} P3`,
        meta: { kind: k, code: `pillar-${k}`, severity: p.p1 > 0 ? 'high' : 'low', actionable: false },
      });
    } else {
      checks.push({
        suite: k,
        name: `${p.label}: 100/100 sin hallazgos`,
        status: 'pass',
        detail: '',
        meta: { kind: k },
      });
    }
  }

  log(`\n✅ Auditoría 360° completada en ${(auditResult.durationMs / 1000).toFixed(1)}s → ${overallScore}/100 (${grade})`);
  for (const k of PILLAR_KEYS) {
    const p = pillars[k];
    log(`   ${PILLAR_META[k].icon} ${PILLAR_META[k].label.padEnd(28)} ${String(p.score).padStart(3)}/100  (${p.p1} P1 · ${p.p2} P2 · ${p.p3} P3)`);
  }
  log(`   🔄 Ciclo de vida: ${ledger.counts.new} nuevos · ${ledger.counts.persistent} persistentes · ${ledger.counts.regressed} regresiones · ${ledger.counts.resolved} resueltos`);
  log(`   📄 Dashboard HTML: ${path.join(artifactsDir, htmlLatest)}`);

  return {
    ...auditResult,
    ledger,
    checks,
    markdown: md,
    summary: {
      overallScore,
      grade,
      totalFindings: findings.length,
      p1: findings.filter((f) => f.priority === 'P1').length,
      p2: findings.filter((f) => f.priority === 'P2').length,
      p3: findings.filter((f) => f.priority === 'P3').length,
    },
  };
}

// ---------------------------------------------------------------- CLI suelto
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const flag = (n) => args.includes(n);
  const val = (n) => {
    const i = args.indexOf(n);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : '';
  };
  const isCert = flag('--cert') || process.env.CERT_MODE === '1';
  const base = val('--url') || process.env.PROD_BASE_URL || (isCert
    ? (process.env.CERT_BASE_URL || 'https://gen-yoga-studio.github.io/GEN-YOGA-CERT')
    : 'https://genyoga.studio');
  const artifactsDir = val('--out') ? path.resolve(val('--out')) : path.resolve(process.cwd(), 'nightly-reports');
  const includePsi = flag('--psi');
  const includeAiReview = flag('--ai');
  const quick = flag('--quick');

  const res = await runAudit360({ base, isCert, artifactsDir, includePsi, includeAiReview, quick });
  const hasBlocking = res.findings.some((f) => f.blocking);
  process.exit(hasBlocking ? 1 : 0);
}
