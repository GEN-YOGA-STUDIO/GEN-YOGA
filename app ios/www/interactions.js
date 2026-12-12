/* interactions.js — Analítica de interacciones GEN Yoga (privacidad estricta)
 * Registra page_view, click, cta_click, share y app_download en
 * public.app_interaction_events vía RPC report_app_interaction (Supabase).
 *
 * No almacena user_id, email ni datos personales: solo un session_anon_id
 * aleatorio por pestaña (sessionStorage) y metadatos saneados en servidor.
 *
 * Ponderación oficial v2 (la misma que aplica el RPC en base de datos):
 *   page_view=1 · click=1 · share=3 · cta_click=4 · app_download=10
 *   scroll_depth=1 · engagement=1
 * El dashboard admin agrega por día (Europe/Madrid) vía v_daily_interactions.
 */
(function () {
  'use strict';

  var SUPA_RPC_URL = 'https://jkjifmrrlyncuwpjhxvk.supabase.co/rest/v1/rpc/report_app_interaction';
  var SUPA_ANON_KEY = 'sb_publishable_xnIELom1ouXaBDJNYaWDAQ_VJNjlnIK';
  var QUEUE_KEY = 'gy_interactions_offline_queue';
  var SID_KEY = 'gy_ia_session_id';
  var MAX_EVENTS_PER_SESSION = 80;
  var sentCount = 0;

  function safeGet(storage, key) {
    try { return storage ? storage.getItem(key) : null; } catch (e) { return null; }
  }
  function safeSet(storage, key, val) {
    try { if (storage) storage.setItem(key, val); } catch (e) { /* quota/privacy mode */ }
  }

  var sessionAnonId = safeGet(window.sessionStorage, SID_KEY);
  if (!sessionAnonId) {
    try {
      sessionAnonId = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? 'ia-' + window.crypto.randomUUID()
        : 'ia-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    } catch (e) {
      sessionAnonId = 'ia-' + Date.now().toString(36);
    }
    safeSet(window.sessionStorage, SID_KEY, sessionAnonId);
  }

  var metaVer = '';
  try {
    var m = document.querySelector('meta[name="application-version"]');
    if (m && m.getAttribute('content')) metaVer = String(m.getAttribute('content')).trim();
  } catch (e) {}

  function detectPlatform() {
    try {
      if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
        var ua = navigator.userAgent || '';
        if (/android/i.test(ua)) return 'android';
        return 'ios';
      }
    } catch (e) {}
    return 'web';
  }
  var platformKey = detectPlatform();

  function currentPageName() {
    try {
      var p = window.location.pathname || '';
      var name = p.split('/').pop() || 'index.html';
      return name;
    } catch (e) { return 'web'; }
  }

  function enqueueOffline(payload) {
    try {
      var raw = safeGet(window.localStorage, QUEUE_KEY);
      var arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) arr = [];
      arr.push(payload);
      if (arr.length > 8) arr = arr.slice(arr.length - 8);
      safeSet(window.localStorage, QUEUE_KEY, JSON.stringify(arr));
    } catch (e) {}
  }

  function sendPayload(payload) {
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        enqueueOffline(payload);
        return;
      }
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 4000) : null;
      fetch(SUPA_RPC_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': SUPA_ANON_KEY },
        body: JSON.stringify(payload),
        keepalive: true,
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (res) {
        if (tid) clearTimeout(tid);
        if (!res || !res.ok) enqueueOffline(payload);
      }).catch(function () {
        if (tid) clearTimeout(tid);
        enqueueOffline(payload);
      });
    } catch (e) {}
  }

  function flushOfflineQueue() {
    try {
      var raw = safeGet(window.localStorage, QUEUE_KEY);
      if (!raw) return;
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr) || arr.length === 0) {
        safeSet(window.localStorage, QUEUE_KEY, '');
        return;
      }
      safeSet(window.localStorage, QUEUE_KEY, '');
      arr.slice(0, 8).forEach(function (item, idx) {
        setTimeout(function () { sendPayload(item); }, idx * 300);
      });
    } catch (e) {}
  }

  function report(eventType, opts) {
    try {
      if (!eventType || sentCount >= MAX_EVENTS_PER_SESSION) return;
      var o = opts || {};
      sentCount++;
      var payload = {
        p_event_type: String(eventType),
        p_page: o.page || currentPageName(),
        p_element: o.element ? String(o.element).slice(0, 120) : null,
        p_platform: platformKey,
        p_app_version: metaVer || null,
        p_context: {
          source: 'web-tracker',
          lang: (document.documentElement.getAttribute('lang') || '').slice(0, 12) || undefined,
          online: (typeof navigator !== 'undefined' ? navigator.onLine !== false : true),
          is_native: platformKey !== 'web'
        },
        p_session_anon_id: sessionAnonId
      };
      // No enviar claves undefined (JSON las omite, ok) pero sí limpiar vacíos.
      Object.keys(payload.p_context).forEach(function (k) {
        if (payload.p_context[k] === undefined) delete payload.p_context[k];
      });
      // Diferir para no impactar el render ni el tap actual.
      setTimeout(function () { sendPayload(payload); }, 0);
    } catch (e) { /* analítica siempre silenciosa */ }
  }

  // ---------------- page_view (1 por página por sesión de pestaña) ----------------
  function trackPageView() {
    var flagKey = 'gy_ia_pv_' + currentPageName();
    if (safeGet(window.sessionStorage, flagKey)) return;
    safeSet(window.sessionStorage, flagKey, '1');
    report('page_view');
  }

  // ---------------- clasificación de clicks ----------------
  var CTA_RE = /(reserv|apunt|comprar|buy|pasar|pass|sign.?up|registro|register|join|inscrib|aplicar|pagar|pay|checkout|contratar|booking|book\b|apuntarse|empezar|start|probar|trial)/i;
  var SHARE_RE = /(compartir|share|whatsapp.*send|intent\/tweet|sharer)/i;

  function classifyClick(el, ev) {
    try {
      var track = el.getAttribute && el.getAttribute('data-track');
      if (track === 'app-download' || track === 'app_download') return 'app_download';
      if (track === 'cta' || track === 'cta_click') return 'cta_click';
      if (track === 'share') return 'share';

      var href = '';
      try { href = el.href || (el.querySelector && el.querySelector('a') ? el.querySelector('a').href : '') || ''; } catch (e) {}
      if (/play\.google\.com|apps\.apple\.com|app\.genyoga\.studio/i.test(href)) return 'app_download';

      var label = [
        el.getAttribute && el.getAttribute('aria-label'),
        el.getAttribute && el.getAttribute('title'),
        el.textContent
      ].filter(Boolean).join(' ').slice(0, 160);
      var idClass = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).slice(0, 160);

      if (SHARE_RE.test(label) || SHARE_RE.test(idClass) || /sharer|intent\/tweet|wa\.me\/\?text=|api\.whatsapp\.com\/send\?text=/i.test(href)) return 'share';
      if (CTA_RE.test(label) || CTA_RE.test(idClass) || CTA_RE.test(href)) return 'cta_click';
      return 'click';
    } catch (e) {
      return 'click';
    }
  }

  function elementSignature(el) {
    try {
      var parts = [];
      if (el.id) parts.push('#' + el.id);
      var cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      if (cls) parts.push('.' + cls);
      var tag = el.tagName ? el.tagName.toLowerCase() : 'el';
      var txt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return tag + '|' + parts.join('') + '|' + txt;
    } catch (e) { return 'el'; }
  }

  var CLICKED_KEY = 'gy_ia_clicked';
  function alreadyClicked(sig) {
    try {
      var raw = safeGet(window.sessionStorage, CLICKED_KEY);
      var set = raw ? JSON.parse(raw) : {};
      if (!set || typeof set !== 'object') set = {};
      if (set[sig]) return true;
      var keys = Object.keys(set);
      if (keys.length > 400) {
        // Podar los más antiguos para no crecer sin límite.
        keys.slice(0, keys.length - 300).forEach(function (k) { delete set[k]; });
      }
      set[sig] = 1;
      safeSet(window.sessionStorage, CLICKED_KEY, JSON.stringify(set));
      return false;
    } catch (e) { return false; }
  }

  function onDocumentClick(ev) {
    try {
      var t = ev.target;
      if (!t || t.nodeType !== 1) return;
      var el = t.closest ? t.closest('a, button, [role="button"], summary, input[type="submit"], input[type="button"], [data-track]') : null;
      if (!el) return;
      // Ignorar elementos deshabilitados o puramente decorativos.
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;
      var sig = elementSignature(el);
      if (alreadyClicked(sig)) return;
      var type = classifyClick(el, ev);
      var label = (el.textContent || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 120);
      report(type, { element: label || sig });
    } catch (e) {}
  }

  // ---------------- scroll depth (hitos 25/50/75/100%, 1 vez por página/sesión) ----------------
  var SCROLL_MILESTONES = [25, 50, 75, 100];
  function trackScrollDepth() {
    var fired = {};
    var ticking = false;
    function check() {
      ticking = false;
      try {
        var doc = document.documentElement;
        var scrollTop = window.pageYOffset || doc.scrollTop || 0;
        var scrollHeight = Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0);
        var clientHeight = window.innerHeight || doc.clientHeight || 1;
        var denom = Math.max(scrollHeight - clientHeight, 1);
        var pct = Math.min(100, Math.round((scrollTop / denom) * 100));
        SCROLL_MILESTONES.forEach(function (m) {
          if (pct >= m && !fired[m]) {
            fired[m] = true;
            var flagKey = 'gy_ia_scroll_' + currentPageName() + '_' + m;
            if (!safeGet(window.sessionStorage, flagKey)) {
              safeSet(window.sessionStorage, flagKey, '1');
              report('scroll_depth', { element: 'depth_' + m });
            }
          }
        });
      } catch (e) {}
    }
    window.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; setTimeout(check, 150); }
    }, { passive: true });
    window.addEventListener('resize', function () {
      if (!ticking) { ticking = true; setTimeout(check, 150); }
    });
    // Evaluación inicial (scroll restaurado, página corta, imágenes aún cargando).
    setTimeout(check, 500);
    window.addEventListener('load', function () { setTimeout(check, 500); });
  }

  // ---------------- engagement: página visible ≥30 s (1 vez por página/sesión) ----------------
  var visibleSince = Date.now();
  var engagedSent = false;
  function maybeSendEngagement() {
    if (engagedSent) return;
    var secs = Math.round((Date.now() - visibleSince) / 1000);
    if (secs < 30) return;
    engagedSent = true;
    try {
      var flagKey = 'gy_ia_eng_' + currentPageName();
      if (safeGet(window.sessionStorage, flagKey)) return;
      safeSet(window.sessionStorage, flagKey, '1');
      report('engagement', { element: 'visible_' + Math.min(secs, 600) + 's' });
    } catch (e) {}
  }
  function trackEngagement() {
    // Disparo a los ~35 s si la página sigue visible (cubre pestañas que no se ocultan nunca).
    setTimeout(function () {
      if (document.visibilityState === 'visible') maybeSendEngagement();
    }, 35000);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        maybeSendEngagement();
      } else {
        visibleSince = Date.now();
      }
    });
    window.addEventListener('pagehide', maybeSendEngagement);
  }

  // ---------------- arranque ----------------
  function init() {
    trackPageView();
    flushOfflineQueue();
    trackScrollDepth();
    trackEngagement();
    document.addEventListener('click', onDocumentClick, true);
    window.addEventListener('online', flushOfflineQueue);
    // Reintento pasivo si la pestaña vuelve a primer plano.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') flushOfflineQueue();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
