// GEN Yoga — Capacitor native bridge (iOS + Android).
// - Enlaces externos (maps, wa.me, instagram, stripe, supabase auth...) se abren
//   en el navegador del sistema via @capacitor/browser cuando existe,
//   con fallback seguro a window.open. Evita que el WebView se quede
//   atrapado en una pagina externa sin boton atras ("la app se cuelga").
// - Boton atras de Android: si hay modales abiertos los cierra, si no
//   navega atras o minimiza en la pagina principal en vez de cerrar de golpe.
// - Banner offline no bloqueante cuando no hay red.
// - Oculta la splash en cuanto la web esta lista (con timeout de seguridad).
// Todo con guards: en web movil/escritorio no hace nada y nunca lanza.
(function () {
  'use strict';

  var EXTERNAL_HOSTS = [
    'google.com', 'maps.google.com', 'wa.me', 'api.whatsapp.com',
    'instagram.com', 'facebook.com',
    'checkout.stripe.com', 'billing.stripe.com',
    'youtube.com', 'youtube-nocookie.com', 'youtu.be',
    'cdn.jsdelivr.net'
  ];

  function isNative() {
    try {
      if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function') {
        return window.Capacitor.isNativePlatform();
      }
      if (window.Capacitor && typeof window.Capacitor.getPlatform === 'function') {
        return window.Capacitor.getPlatform() !== 'web';
      }
      return window.location.protocol === 'capacitor:' || window.location.protocol === 'ionic:';
    } catch (e) {
      return false;
    }
  }

  var origWindowOpen = typeof window.open === 'function' ? window.open.bind(window) : null;
  var rawFetch = typeof window.fetch === 'function' ? window.fetch.bind(window) : null;
  var GY_BOOT_START_MS = (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? Math.max(0, performance.now())
    : 0;

  function isNativeAppIntentUrl(raw) {
    var url;
    try {
      url = new URL(raw, window.location.href);
    } catch (e) {
      return false;
    }
    var proto = (url.protocol || '').toLowerCase();
    if (proto === 'mailto:' || proto === 'tel:' || proto === 'sms:' ||
        proto === 'whatsapp:' || proto === 'instagram:' ||
        proto === 'comgooglemaps:' || proto === 'googlemaps:' || proto === 'geo:') {
      return true;
    }
    if (proto !== 'http:' && proto !== 'https:') return false;
    var host = (url.hostname || '').toLowerCase();
    var pathname = (url.pathname || '').toLowerCase();
    if (host === 'wa.me' || host === 'api.whatsapp.com') return true;
    if (host === 'instagram.com' || host === 'www.instagram.com') return true;
    if (host === 'maps.google.com' || host === 'maps.app.goo.gl' || host === 'maps.apple.com') return true;
    if ((host === 'google.com' || host === 'www.google.com') && pathname.indexOf('/maps') === 0) return true;
    return false;
  }

  function normalizeExternalTarget(raw) {
    var url;
    try {
      url = new URL(raw, window.location.href);
    } catch (e) {
      return String(raw || '');
    }
    var isLocalWebView = url.protocol === 'capacitor:' || url.protocol === 'ionic:' ||
      ((url.hostname === 'localhost' || url.hostname === '127.0.0.1') && !url.port);
    if (isLocalWebView) {
      var cleanPath = (url.pathname || '/index.html').replace(/^\/+/, '');
      return 'https://genyoga.studio/' + cleanPath + (url.search || '') + (url.hash || '');
    }
    return url.href;
  }

  function isExternalUrl(raw) {
    var url;
    try {
      url = new URL(raw, window.location.href);
    } catch (e) {
      return false;
    }
    if (isNativeAppIntentUrl(url.href)) return true;
    if (url.origin === window.location.origin) return false;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    var host = (url.hostname || '').toLowerCase();
    // Supabase auth / functions y el propio dominio van dentro del WebView salvo target="_blank".
    if (host.indexOf('supabase.co') !== -1) return false;
    if (host === 'genyoga.studio' || host.endsWith('.genyoga.studio')) return false;
    if (host === 'localhost' || host === '127.0.0.1') return false;
    return true;
  }

  function openExternal(rawUrl) {
    var url = normalizeExternalTarget(rawUrl);
    if (!url) return;

    if (url.indexOf('app-settings:') === 0) {
      try {
        if (origWindowOpen) origWindowOpen(url, '_system');
        else window.location.href = url;
      } catch (e) { window.location.href = url; }
      return;
    }

    // 1) Apps nativas (WhatsApp, Instagram, Maps, Mail, Tel): handoff directo al SO
    //    sin atrapar al usuario en SafariVC / Custom Tab.
    if (isNativeAppIntentUrl(url)) {
      try {
        if (origWindowOpen) {
          var opened = origWindowOpen(url, '_system');
          if (opened) return;
          var openedBlank = origWindowOpen(url, '_blank', 'noopener');
          if (openedBlank) return;
        }
      } catch (e) { /* fallback abajo */ }
      try {
        var proto = new URL(url).protocol.toLowerCase();
        if (proto === 'http:' || proto === 'https:') {
          var BrowserForIntent = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
          if (BrowserForIntent && typeof BrowserForIntent.open === 'function') {
            BrowserForIntent.open({ url: url, toolbarColor: '#26160c', presentationStyle: 'popover' }).catch(function () {
              window.location.href = url;
            });
            return;
          }
        }
      } catch (e) {}
      window.location.href = url;
      return;
    }

    // 2) Pasarela Stripe, Portal de facturación y páginas web/legales:
    //    Chrome Custom Tabs (Android) y SFSafariViewController (iOS).
    try {
      var Browser = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
      if (Browser && typeof Browser.open === 'function') {
        Browser.open({ url: url, toolbarColor: '#26160c', presentationStyle: 'popover' }).catch(function () {
          if (origWindowOpen) {
            origWindowOpen(url, '_system') || origWindowOpen(url, '_blank', 'noopener');
          }
        });
        return;
      }
    } catch (e) { /* fallback abajo */ }
    try {
      if (origWindowOpen) {
        var w = origWindowOpen(url, '_system');
        if (!w) origWindowOpen(url, '_blank', 'noopener,noreferrer');
        return;
      }
    } catch (e) {}
    window.location.href = url;
  }

  window.gyOpenExternal = openExternal;

  function isAndroidNative() {
    try {
      if (!isNative()) return false;
      if (window.Capacitor && typeof window.Capacitor.getPlatform === 'function') {
        return window.Capacitor.getPlatform() === 'android';
      }
      return /Android/i.test(navigator.userAgent || '');
    } catch (e) {
      return false;
    }
  }

  function syncAndroidStatusBar() {
    try {
      if (!isAndroidNative()) return;
      if (document.documentElement) {
        document.documentElement.classList.add('is-android-app');
      }
      var StatusBar = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.StatusBar;
      if (!StatusBar || typeof StatusBar.setStyle !== 'function') return;
      var applyStyle = function () {
        try {
          var isSpaHome = !!document.getElementById('native-app-view');
          var shield = document.getElementById('gy-notch-shield');
          var shieldVisible = false;
          if (!isSpaHome && shield) {
            var rect = shield.getBoundingClientRect();
            var cs = window.getComputedStyle(shield);
            shieldVisible = cs && cs.display !== 'none' && rect.height >= 12;
          }
          // Light cream header (#f6f1e8) needs DARK icons -> StatusBar style 'LIGHT'
          // Dark cacao notch shield (#26160c) needs LIGHT icons -> StatusBar style 'DARK'
          StatusBar.setStyle({ style: shieldVisible ? 'DARK' : 'LIGHT' }).catch(function () {});
        } catch (e) {}
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', applyStyle);
      } else {
        applyStyle();
      }
      window.addEventListener('load', function () { setTimeout(applyStyle, 60); });
    } catch (e) {}
  }

  function closeAnyModal() {
    try {
      var errBoundary = document.getElementById('gy-error-boundary');
      if (errBoundary && errBoundary.style && errBoundary.style.display !== 'none') {
        errBoundary.style.display = 'none';
        return true;
      }
      if (window.Swal && typeof window.Swal.isVisible === 'function' && window.Swal.isVisible()) {
        window.Swal.close();
        return true;
      }
      var openCalendarPicker = document.querySelector('.flatpickr-calendar.open');
      if (openCalendarPicker) {
        var fpInput = document.querySelector('.flatpickr-input.active') || document.querySelector('.flatpickr-input');
        if (fpInput && fpInput._flatpickr && typeof fpInput._flatpickr.close === 'function') {
          fpInput._flatpickr.close();
        } else {
          openCalendarPicker.classList.remove('open');
        }
        return true;
      }
      // Sheet modales de la app nativa (index.html) en orden de apilado (z-index superior primero):
      if (typeof window.closeNativeDeleteSheet === 'function') {
        var deleteSheet = document.getElementById('native-delete-sheet');
        if (deleteSheet && deleteSheet.classList.contains('open')) {
          window.closeNativeDeleteSheet();
          return true;
        }
      }
      if (typeof window.closeNativeConfirm === 'function') {
        var confirmSheet = document.getElementById('native-confirm-sheet');
        if (confirmSheet && confirmSheet.classList.contains('open')) {
          window.closeNativeConfirm();
          return true;
        }
      }
      if (document.body && document.body.classList.contains('gy-video-fullscreen') &&
          typeof window.__salirPantallaCompletaOnline === 'function') {
        if (window.__salirPantallaCompletaOnline()) return true;
      }
      if (typeof window.__cerrarReproductorOnlineVisible === 'function') {
        if (window.__cerrarReproductorOnlineVisible()) return true;
      }
      if (typeof window.closeNativeBookedSheet === 'function') {
        var bookedSheet = document.getElementById('native-booked-sheet');
        if (bookedSheet && bookedSheet.classList.contains('open')) {
          window.closeNativeBookedSheet();
          return true;
        }
      }
      // v18.8: Tarifas es una pantalla propia de la app (no una hoja): al volver
      // atrás sale de ella antes que de la ficha de clase.
      if (typeof window.closeNativeTarifasSheet === 'function' && window.currentTab === 'tarifas') {
        window.closeNativeTarifasSheet();
        return true;
      }
      if (typeof window.closeNativeDetail === 'function') {
        var sheet = document.getElementById('native-detail-sheet');
        if (sheet && sheet.classList.contains('open')) {
          window.closeNativeDetail();
          return true;
        }
      }
      if (typeof window.cerrarFlashWelcomeModal === 'function') {
        var flash = document.getElementById('flash-welcome-modal');
        if (flash && !flash.classList.contains('pointer-events-none') && !flash.hasAttribute('inert')) {
          window.cerrarFlashWelcomeModal();
          return true;
        }
      }
      if (typeof window.closeModal === 'function') {
        var overlay = document.getElementById('modal-overlay');
        if (overlay && !overlay.classList.contains('hidden')) {
          window.closeModal();
          return true;
        }
      }
      // Calendario público (clases.html): cerrar el panel antes de salir de la página.
      if (document.body && document.body.classList.contains('gy-calendar-open') &&
          window.GENPublicCalendar && typeof window.GENPublicCalendar.close === 'function') {
        window.GENPublicCalendar.close();
        return true;
      }
      // Ficha de maestro (maestros.html): cerrar el modal antes de salir.
      if (document.body && document.body.classList.contains('teacher-modal-open') &&
          typeof window.closeTeacherModal === 'function') {
        window.closeTeacherModal({ syncUrl: false });
        return true;
      }
      // Modales de perfil/gestión (profile.html) y diálogos visibles
      var openModals = document.querySelectorAll('div[id^="modal-"]:not(.hidden), .modal-backdrop:not(.hidden), [role="dialog"]:not(.hidden)');
      for (var i = openModals.length - 1; i >= 0; i--) {
        var el = openModals[i];
        if (!el || el.id === 'flash-welcome-modal' || el.id === 'public-calendar-panel') continue;
        var cs = window.getComputedStyle(el);
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (typeof window.closeModal === 'function' && el.id === 'modal-historia') {
          window.closeModal();
          return true;
        }
        var closeTrigger = el.querySelector('[data-close-modal], button[aria-label*="Cerrar" i], button[aria-label*="Close" i]');
        if (closeTrigger && typeof closeTrigger.click === 'function') {
          closeTrigger.click();
        } else {
          el.classList.add('hidden');
          if (document.body && document.body.style.overflow === 'hidden') {
            document.body.style.overflow = '';
          }
        }
        return true;
      }
      // Menús o selectores desplegados (p. ej. menú móvil o selector con aria-expanded="true")
      var expandedToggle = document.querySelector('[aria-expanded="true"][aria-controls]');
      if (expandedToggle && typeof expandedToggle.click === 'function') {
        expandedToggle.click();
        return true;
      }
    } catch (e) { /* ignorar */ }
    return false;
  }

  function activeBridgeLang() {
    try {
      var stored = localStorage.getItem('yoga-lang');
      if (stored === 'en' || stored === 'es') return stored;
    } catch (e) { console.warn('[capacitor-bridge] lang read fallback:', e); }
    var docLang = (document.documentElement && document.documentElement.lang) || 'es';
    return String(docLang).toLowerCase().startsWith('en') ? 'en' : 'es';
  }

  function bridgeText(key) {
    var en = activeBridgeLang() === 'en';
    var values = {
      offline: en
        ? 'Offline · Current view preserved. Check your connection before booking or refreshing.'
        : 'Sin conexión · Vista conservada. Revisa tu red para reservar o actualizar.',
      reconnecting: en
        ? 'Offline · Showing saved data. Reconnecting...'
        : 'Sin conexión · Mostrando datos guardados. Reconectando...',
      restored: en
        ? 'Back online · Syncing session, balance and live schedule...'
        : 'Conexión recuperada · Sincronizando sesión, saldo y horario en directo...',
      networkError: en
        ? 'We could not confirm the connection. Your session and last view are still here.'
        : 'No pudimos confirmar la conexión. Tu sesión y la última vista siguen disponibles.',
      unexpectedError: en
        ? 'Something interrupted this view. You can retry safely without losing your session.'
        : 'Algo interrumpió esta vista. Puedes reintentar sin perder tu sesión.',
      exitConfirm: en
        ? 'Press back again to minimize GEN Yoga'
        : 'Pulsa atrás de nuevo para minimizar GEN Yoga'
    };
    return values[key] || values.unexpectedError;
  }

  function ensureErrorBoundary() {
    try {
      if (document.getElementById('gy-error-boundary')) return document.getElementById('gy-error-boundary');
      var wrap = document.createElement('div');
      wrap.id = 'gy-error-boundary';
      wrap.classList.add('capacitor-error-boundary');
      wrap.setAttribute('role', 'alertdialog');
      wrap.setAttribute('aria-live', 'assertive');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:13000;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(38,22,12,0.52);backdrop-filter:blur(4px);';
      wrap.innerHTML =
        '<div style="background:#faf7f2;color:#3c2a21;max-width:360px;width:100%;border-radius:22px;padding:22px;text-align:center;box-shadow:0 18px 40px rgba(0,0,0,0.32);border:1px solid rgba(78,52,46,0.14);font-family:Montserrat Arabic,Montserrat,sans-serif">' +
          '<div style="width:46px;height:46px;margin:0 auto 12px;border-radius:14px;background:rgba(171,89,61,0.14);color:#ab593d;display:grid;place-items:center;font-size:22px;font-weight:800">!</div>' +
          '<h3 id="gy-eb-title" style="margin:0 0 8px;font-size:17px;font-weight:800;color:#26160c">Ha ocurrido un problema inesperado</h3>' +
          '<p id="gy-eb-desc" style="margin:0 0 16px;font-size:13px;line-height:1.45;color:rgba(60,42,33,0.82)">Es posible que la conexión se haya interrumpido. Puedes reintentar sin perder tu sesión.</p>' +
          '<div style="display:flex;flex-direction:column;gap:8px">' +
            '<button id="gy-eb-retry" type="button" style="width:100%;padding:12px 14px;border:none;border-radius:14px;background:#ab593d;color:#fff;font-size:13px;font-weight:800;cursor:pointer">Reintentar</button>' +
            '<button id="gy-eb-close" type="button" style="width:100%;padding:10px 14px;border:1px solid rgba(78,52,46,0.18);border-radius:14px;background:transparent;color:#3c2a21;font-size:12px;font-weight:700;cursor:pointer">Seguir en la página</button>' +
          '</div>' +
        '</div>';
      var attach = function () {
        if (document.body && !document.getElementById('gy-error-boundary')) {
          document.body.appendChild(wrap);
        }
      };
      if (document.body) attach();
      else document.addEventListener('DOMContentLoaded', attach);
      var closeBtn = wrap.querySelector('#gy-eb-close');
      var retryBtn = wrap.querySelector('#gy-eb-retry');
      if (closeBtn) {
        closeBtn.addEventListener('click', function () { wrap.style.display = 'none'; });
      }
      if (retryBtn) {
        retryBtn.addEventListener('click', function () {
          wrap.style.display = 'none';
          if (typeof window.__gyRetryLastSafeState === 'function') {
            window.__gyRetryLastSafeState();
          }
        });
      }
      window.__gyErrorBoundaryEl = wrap;
      return wrap;
    } catch (e) {
      console.warn('[capacitor-bridge] ensureErrorBoundary skipped:', e);
      return null;
    }
  }

  function showGlobalErrorBoundary(customMsg) {
    try {
      var wrap = ensureErrorBoundary();
      if (!wrap) return;
      var en = activeBridgeLang() === 'en';
      var titleEl = wrap.querySelector('#gy-eb-title');
      var descEl = wrap.querySelector('#gy-eb-desc');
      var retryEl = wrap.querySelector('#gy-eb-retry');
      var closeEl = wrap.querySelector('#gy-eb-close');
      if (titleEl) titleEl.textContent = en ? 'Something interrupted this view' : 'Ha ocurrido un problema inesperado';
      if (descEl) {
        descEl.textContent = customMsg || bridgeText('unexpectedError');
      }
      if (retryEl) retryEl.textContent = en ? 'Retry safely' : 'Reintentar ahora';
      if (closeEl) closeEl.textContent = en ? 'Continue viewing' : 'Seguir en la página';
      wrap.style.display = 'flex';
    } catch (e) {
      console.warn('[capacitor-bridge] showGlobalErrorBoundary failed:', e);
    }
  }

  window.__gyShowErrorBoundary = showGlobalErrorBoundary;
  window.__gyRetryLastSafeState = function () {
    try {
      var hadAppContent = false;
      var appRoot = document.getElementById('native-app-content') || document.getElementById('app-view') || document.querySelector('main');
      if (appRoot && appRoot.children && appRoot.children.length > 0 && appRoot.textContent.trim().length > 0) {
        hadAppContent = true;
      }
      if (hadAppContent) {
        window.dispatchEvent(new CustomEvent('genyoga:network-restored'));
        window.dispatchEvent(new CustomEvent('genyoga:app-active'));
      } else {
        window.location.reload();
      }
    } catch (e) {
      window.location.reload();
    }
  };

  function installGlobalErrorBoundary() {
    ensureErrorBoundary();
    var lastErrorShownAt = 0;
    var isIgnorableError = function (msg) {
      var s = String(msg || '');
      if (!s) return true;
      return /ResizeObserver loop|Script error\.|Non-Error promise rejection|AbortError|Solicitud cancelada|Load failed/i.test(s);
    };
    window.addEventListener('error', function (ev) {
      try {
        var msg = ev && (ev.message || (ev.error && ev.error.message)) || '';
        if (isIgnorableError(msg)) return;
        console.error('[ErrorBoundary]', msg, ev && ev.error);
        if (window.gyTelemetry && typeof window.gyTelemetry.captureError === 'function') {
          window.gyTelemetry.captureError('js_error', ev && ev.error ? ev.error : msg, {
            source: ev && ev.filename ? String(ev.filename).split('/').pop() + ':' + (ev.lineno || 0) : 'window.error'
          });
        }
        var now = Date.now();
        if (now - lastErrorShownAt > 8000) {
          lastErrorShownAt = now;
          showGlobalErrorBoundary();
        }
      } catch (innerErr) {
        console.warn('[ErrorBoundary] handler error:', innerErr);
      }
    });
    window.addEventListener('unhandledrejection', function (ev) {
      try {
        var reason = ev && ev.reason;
        var msg = (reason && reason.message) ? reason.message : String(reason || '');
        if (isIgnorableError(msg)) return;
        console.error('[ErrorBoundary:Promise]', msg, reason);
        var isNetworkOrTimeout = /Tiempo de espera|Failed to fetch|NetworkError|Sin conexión|offline|Load failed/i.test(msg);
        if (window.gyTelemetry && typeof window.gyTelemetry.captureError === 'function') {
          window.gyTelemetry.captureError(isNetworkOrTimeout ? 'network_error' : 'promise_rejection', reason || msg, {
            source: 'unhandledrejection'
          });
        }
        var now = Date.now();
        if (!isNetworkOrTimeout && now - lastErrorShownAt > 10000) {
          lastErrorShownAt = now;
          showGlobalErrorBoundary();
        }
      } catch (innerErr) {
        console.warn('[ErrorBoundary:Promise] handler error:', innerErr);
      }
    });
  }

  function ensureOfflineBanner() {
    try {
      if (document.getElementById('gy-offline-banner')) return;
      var bar = document.createElement('div');
      bar.id = 'gy-offline-banner';
      bar.setAttribute('role', 'status');
      bar.setAttribute('aria-live', 'polite');
      bar.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(env(safe-area-inset-bottom,0px) + 12px);' +
        'z-index:12000;display:none;text-align:center;font-size:13px;font-weight:600;' +
        'background:#3c2a21;color:#faf7f2;padding:10px 14px;border-radius:12px;' +
        'box-shadow:0 8px 24px rgba(0,0,0,.35);transition:background 0.25s ease;';
      bar.textContent = bridgeText('reconnecting');
      document.addEventListener('DOMContentLoaded', function () {
        if (document.body && !document.getElementById('gy-offline-banner')) document.body.appendChild(bar);
      });
      if (document.body) document.body.appendChild(bar);
      window.__gyOfflineBanner = bar;
    } catch (e) { console.warn('[capacitor-bridge] ensureOfflineBanner failed:', e); }
  }

  var wasOfflineState = false;
  var restoredHideTimer = null;
  function setOffline(offline, reason) {
    try {
      var bar = document.getElementById('gy-offline-banner') || window.__gyOfflineBanner;
      if (!bar) return;
      if (restoredHideTimer) {
        clearTimeout(restoredHideTimer);
        restoredHideTimer = null;
      }
      var lift = 12;
      try {
        var lang = document.getElementById('floating-lang-selector');
        if (lang) {
          var cs = window.getComputedStyle(lang);
          var r = lang.getBoundingClientRect();
          if (cs && cs.bottom !== 'auto' && cs.display !== 'none' &&
              r.bottom > window.innerHeight - 120 && r.width > 0) {
            lift = 64;
          }
        }
      } catch (e) { console.warn('[capacitor-bridge] lift calc fallback:', e); }
      bar.style.bottom = 'calc(env(safe-area-inset-bottom,0px) + ' + lift + 'px)';

      if (!offline) {
        if (wasOfflineState) {
          wasOfflineState = false;
          bar.style.background = '#1e6b43';
          bar.textContent = bridgeText('restored');
          bar.style.display = 'block';
          restoredHideTimer = setTimeout(function () {
            bar.style.display = 'none';
          }, 2400);
        } else {
          bar.style.display = 'none';
        }
        return;
      }

      wasOfflineState = true;
      bar.style.background = reason === 'network-error' ? '#7c4a12' : '#3c2a21';
      bar.textContent = bridgeText(reason && reason !== 'offline' ? 'networkError' : 'offline');
      bar.style.display = 'block';
    } catch (e) { console.warn('[capacitor-bridge] setOffline failed:', e); }
  }

  function watchConnectivity(native) {
    ensureOfflineBanner();
    var activeReason = 'offline';
    var update = function (reason) {
      try {
        var offline = reason === 'network-error' || reason === 'offline' || navigator.onLine === false;
        activeReason = offline ? (reason || 'offline') : null;
        var previousOffline = wasOfflineState;
        setOffline(offline, activeReason);
        window.__gyConnectivityOffline = offline;
        if (offline !== previousOffline) {
          window.dispatchEvent(new CustomEvent(offline ? 'genyoga:network-error' : 'genyoga:network-restored', {
            detail: { reason: activeReason }
          }));
        }
      } catch (e) { console.warn('[capacitor-bridge] connectivity update failed:', e); }
    };
    window.addEventListener('online', function () { update(null); });
    window.addEventListener('offline', function () { update('offline'); });
    window.addEventListener('genyoga:network-error', function (event) {
      update((event && event.detail && event.detail.reason) || 'network-error');
    });
    update(navigator.onLine === false ? 'offline' : null);
    try {
      var Network = native && window.Capacitor.Plugins && window.Capacitor.Plugins.Network;
      if (Network && typeof Network.getStatus === 'function') {
        Network.getStatus().then(function (s) {
          update(s && s.connected === false ? 'offline' : null);
        }).catch(function (err) {
          console.warn('[capacitor-bridge] Network.getStatus failed:', err);
        });
        if (typeof Network.addListener === 'function') {
          Network.addListener('networkStatusChange', function (s) {
            update(s && s.connected === false ? 'offline' : null);
          });
        }
      }
    } catch (e) { console.warn('[capacitor-bridge] Network plugin unavailable:', e); }
  }

  function hideSplash(native) {
    var done = false;
    var hide = function () {
      if (done) return;
      done = true;
      var runHide = function () {
        try {
          var Splash = native && window.Capacitor.Plugins && window.Capacitor.Plugins.SplashScreen;
          if (Splash && typeof Splash.hide === 'function') {
            Splash.hide({ fadeOutDuration: 220 }).catch(function () {});
          }
        } catch (e) { /* ignorar */ }
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function () { requestAnimationFrame(runHide); });
      } else {
        runHide();
      }
    };
    if (document.readyState === 'complete') hide();
    else window.addEventListener('load', hide);
    setTimeout(hide, 3200); // seguridad: nunca dejar la splash colgada
  }

  // Retorno a la app tras el pago o Universal Links / custom scheme en iOS y Android.
  function resolveIncomingAppTarget(raw) {
    if (!raw || typeof raw !== 'string') return null;
    var url = new URL(raw);
    var isCustomScheme = url.protocol === 'com.genyoga.app:' || url.protocol === 'gen.yoga.app:';
    var isWebHost = url.protocol === 'https:' && (url.hostname === 'genyoga.studio' || url.hostname.endsWith('.genyoga.studio'));
    if (!isCustomScheme && !isWebHost) return null;

    var rawPath = url.pathname || '';
    if (isCustomScheme && url.hostname && /^[A-Za-z0-9_-]+\.html$/.test(url.hostname) && (!rawPath || rawPath === '/')) {
      rawPath = '/' + url.hostname;
    } else if (isCustomScheme && url.hostname && url.hostname !== 'open' && (!rawPath || rawPath === '/')) {
      // Soportar rutas cortas tipo com.genyoga.app://profile o gen.yoga.app://perfil
      if (url.hostname === 'perfil' || url.hostname === 'profile') rawPath = '/profile.html';
      else if (url.hostname === 'tarifas') rawPath = '/tarifas.html';
      else if (url.hostname === 'clases') rawPath = '/clases.html';
      else if (url.hostname === 'consultas') rawPath = '/consultas.html';
      else if (url.hostname === 'eventos') rawPath = '/eventos.html';
      else if (url.hostname === 'ofertas') rawPath = '/ofertas.html';
      else if (url.hostname === 'success') rawPath = '/success.html';
      else if (url.hostname === 'cancel') rawPath = '/cancel.html';
      else rawPath = '/index.html';
    }
    var path = rawPath || '/index.html';
    if (path === '/') path = '/index.html';
    if (!/\.html$/i.test(path) && /^\/(profile|perfil|tarifas|clases|clases_yoga|consultas|eventos|ofertas|maestros|success|cancel|index)$/i.test(path)) {
      path = (path === '/perfil' ? '/profile' : path) + '.html';
    }
    // Enlaces de confirmación de email / recuperación Supabase Auth con tokens en hash/query
    var hasAuthCallback = /(access_token=|token_hash=|type=(recovery|signup|magiclink|email_change)|[?&]code=)/.test((url.search || '') + (url.hash || ''));
    if (hasAuthCallback && path === '/index.html') {
      path = '/profile.html';
    }
    if (!/^\/[A-Za-z0-9_-]+\.html$/.test(path)) return null;

    var relPage = path.replace(/^\/+/, '');
    return {
      href: relPage + (url.search || '') + (url.hash || ''),
      norm: '/' + relPage + (url.search || '') + (url.hash || '')
    };
  }

  function handleIncomingAppUrl(raw) {
    try {
      var resolved = resolveIncomingAppTarget(raw);
      if (!resolved) return;

      // Cerrar SFSafariViewController / Custom Tab si seguía abierto tras deep link.
      try {
        var Browser = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
        if (Browser && typeof Browser.close === 'function') {
          Browser.close().catch(function () {});
        }
      } catch (_) {}

      // Evitar bucles por eventos repetidos sobre la misma URL en cold/warm start.
      try {
        var lastHandled = sessionStorage.getItem('gy_last_deeplink') || '';
        if (lastHandled === raw) return;
        sessionStorage.setItem('gy_last_deeplink', raw);
        setTimeout(function () {
          try {
            if (sessionStorage.getItem('gy_last_deeplink') === raw) {
              sessionStorage.removeItem('gy_last_deeplink');
            }
          } catch (_) {}
        }, 4000);
      } catch (_) {}

      var currentNorm = '/' + (window.location.pathname || '/index.html').replace(/^\/+/, '') +
        (window.location.search || '') + (window.location.hash || '');
      if (currentNorm === '/' + (window.location.search || '') + (window.location.hash || '')) {
        currentNorm = '/index.html' + (window.location.search || '') + (window.location.hash || '');
      }

      window.dispatchEvent(new CustomEvent('genyoga:app-url-open', { detail: { url: raw, target: resolved.href } }));
      var currentPath = '/' + (window.location.pathname || '/index.html').replace(/^\/+/, '');
      if (currentPath === '/') currentPath = '/index.html';
      var resolvedPath = resolved.norm.split('?')[0].split('#')[0];
      var isPaymentDeepLinkOnSamePage = currentPath === resolvedPath && resolved.norm.indexOf('payment_status=') !== -1;
      if (!isPaymentDeepLinkOnSamePage && resolved.norm !== currentNorm) {
        window.location.href = resolved.href;
      }
    } catch (e) { /* ignorar deep links malformados */ }
  }

  function hookAppUrlOpen(native) {
    if (!native) return;
    try {
      var App = window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (!App || typeof App.addListener !== 'function') return;
      App.addListener('appUrlOpen', function (event) {
        handleIncomingAppUrl(event && event.url);
      });
      if (typeof App.getLaunchUrl === 'function') {
        App.getLaunchUrl().then(function (launch) {
          if (launch && launch.url) handleIncomingAppUrl(launch.url);
        }).catch(function () {});
      }
    } catch (e) { /* ignorar */ }
  }

  function hookAppLifecycle(native) {
    var hiddenAt = 0;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        hiddenAt = Date.now();
      } else if (!native && hiddenAt && (Date.now() - hiddenAt) >= 4000) {
        window.dispatchEvent(new CustomEvent('genyoga:app-active'));
      }
    });
    if (!native) return;
    try {
      var App = window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (App && typeof App.addListener === 'function') {
        App.addListener('appStateChange', function (state) {
          if (state && state.isActive) {
            window.dispatchEvent(new CustomEvent('genyoga:app-active'));
          }
        });
      }
    } catch (e) { console.warn('[capacitor-bridge] App listener unavailable:', e); }
    try {
      var Browser = window.Capacitor.Plugins && window.Capacitor.Plugins.Browser;
      if (Browser && typeof Browser.addListener === 'function') {
        Browser.addListener('browserFinished', function () {
          window.dispatchEvent(new CustomEvent('genyoga:browser-finished'));
        });
      }
    } catch (e) { console.warn('[capacitor-bridge] Browser listener unavailable:', e); }
  }

  function showBackExitHint() {
    try {
      if (typeof window.showNativeToast === 'function') {
        window.showNativeToast(bridgeText('exitConfirm'), 'info', 2000);
        return;
      }
      var existing = document.getElementById('gy-back-hint');
      if (!existing) {
        existing = document.createElement('div');
        existing.id = 'gy-back-hint';
        existing.setAttribute('role', 'status');
        existing.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(max(env(safe-area-inset-bottom,0px),var(--safe-area-inset-bottom,0px),12px) + 84px);z-index:12500;background:rgba(38,22,12,0.94);color:#faf7f2;padding:10px 16px;border-radius:20px;font-size:13px;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,0.3);pointer-events:none;white-space:nowrap;';
        if (document.body) document.body.appendChild(existing);
      }
      existing.textContent = bridgeText('exitConfirm');
      existing.style.display = 'block';
      clearTimeout(existing._hideTimer);
      existing._hideTimer = setTimeout(function () {
        existing.style.display = 'none';
      }, 2000);
    } catch (e) {}
  }

  function hookBackButton(native) {
    try {
      var App = native && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
      if (!App || typeof App.addListener !== 'function') return;
      var lastRootBackAt = 0;
      App.addListener('backButton', function (ev) {
        try {
          // Si hay pantalla bloqueante de mantenimiento o actualización obligatoria, minimizar la app
          var blocking = document.getElementById('gy-remote-blocking-overlay');
          if (blocking && blocking.style && blocking.style.display !== 'none') {
            if (typeof App.minimizeApp === 'function') {
              App.minimizeApp().catch(function () {});
            }
            return;
          }
          if (closeAnyModal()) return;
          if (typeof window.__handleNativeBack === 'function' && window.__handleNativeBack()) {
            return;
          }
          var isSpaRoot = !!document.getElementById('native-app-view');
          if (!isSpaRoot) {
            if (ev && ev.canGoBack) {
              window.history.back();
              return;
            }
            window.location.replace('index.html');
            return;
          }
          var now = Date.now();
          if (now - lastRootBackAt < 2200) {
            lastRootBackAt = 0;
            if (typeof App.minimizeApp === 'function') {
              App.minimizeApp().catch(function () {});
            }
          } else {
            lastRootBackAt = now;
            showBackExitHint();
          }
        } catch (e) { /* ignorar */ }
      });
    } catch (e) { /* ignorar */ }
  }

  function hookExternalLinks() {
    document.addEventListener('click', function (ev) {
      try {
        var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
        if (!a) return;
        var href = a.getAttribute('href');
        if (!href || href.charAt(0) === '#' || href.startsWith('javascript:')) return;
        if (a.target === '_blank' || isExternalUrl(href)) {
          // Solo interceptar en app nativa; en web se respeta el comportamiento normal.
          if (!isNative()) return;
          ev.preventDefault();
          openExternal(a.href);
        }
      } catch (e) { /* dejar navegar por defecto */ }
    }, true);
  }

  // Stripe / Supabase y window.open externos en nativo:
  // abrir checkout/portal y enlaces externos fuera del WebView (Chrome Custom Tabs / SFSafariViewController / app nativa).
  function hookStripeRedirects(native) {
    if (!native) return;
    try {
      var origAssign = window.location.assign.bind(window.location);
      window.location.assign = function (url) {
        try {
          var s = String(url);
          if (s.indexOf('checkout.stripe.com') !== -1 || s.indexOf('billing.stripe.com') !== -1 || isExternalUrl(s)) {
            openExternal(s);
            return;
          }
        } catch (e) { /* seguir flujo normal */ }
        return origAssign(url);
      };
    } catch (e) { /* ignorar */ }
    try {
      if (origWindowOpen) {
        window.open = function (url, target, features) {
          try {
            var s = String(url || '');
            if (s && (target === '_system' || target === '_blank' || isExternalUrl(s))) {
              openExternal(s);
              return null;
            }
          } catch (e) { /* seguir flujo normal */ }
          return origWindowOpen(url, target, features);
        };
      }
    } catch (e) { /* ignorar */ }
  }

  // Envoltura universal de red para Supabase (Web y Nativo):
  // - Timeout por defecto (12s en lecturas GET/HEAD, 25s en mutaciones/Edge Functions)
  // - Reintento automático (máx 2) SOLO en lecturas idempotentes GET/HEAD ante fallos transitorios
  // - Nunca reintenta POST/PATCH/PUT/DELETE (mutaciones no idempotentes)
  // - En iOS/Android nativo enruta Edge Functions vía CapacitorHttp (CORS https://genyoga.studio)
  function installResilientFetch(native) {
    try {
      var origFetch = window.fetch;
      if (!origFetch) return;

      var isSupabaseUrl = function (u) {
        return Boolean(u && String(u).indexOf('.supabase.co/') !== -1);
      };
      var isRetryableStatus = function (st) {
        return st === 408 || st === 429 || st === 502 || st === 503 || st === 504;
      };
      var isRetryableFetchError = function (err) {
        var msg = String(err && (err.name || '') + ' ' + (err && err.message) || '').toLowerCase();
        return /failed to fetch|load failed|networkerror|network request failed|tiempo de espera|timeout|aborterror|offline/.test(msg);
      };
      var sleepMs = function (ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
      };
      var mergeSignals = function (extSignal, timeoutMs) {
        if (typeof AbortController === 'undefined') return { signal: extSignal, didTimeout: function () { return false; }, cancel: function () {} };
        var ctrl = new AbortController();
        var timedOut = false;
        var tid = setTimeout(function () {
          timedOut = true;
          try { ctrl.abort(new Error('Tiempo de espera agotado al conectar con el servidor.')); } catch (e) { ctrl.abort(); }
        }, timeoutMs);
        var onExtAbort = function () {
          clearTimeout(tid);
          try { ctrl.abort(extSignal && extSignal.reason); } catch (e) { ctrl.abort(); }
        };
        if (extSignal) {
          if (extSignal.aborted) {
            onExtAbort();
          } else {
            try { extSignal.addEventListener('abort', onExtAbort, { once: true }); } catch (e) { console.warn('[resilient-fetch] signal attach:', e); }
          }
        }
        return {
          signal: ctrl.signal,
          didTimeout: function () { return timedOut; },
          cancel: function () {
            clearTimeout(tid);
            if (extSignal && typeof extSignal.removeEventListener === 'function') {
              try { extSignal.removeEventListener('abort', onExtAbort); } catch (e) { /* cleanup */ }
            }
          }
        };
      };

      window.fetch = async function (resource, init) {
        var url = (typeof resource === 'string')
          ? resource
          : (resource && resource.url ? resource.url : '');
        var method = ((init && init.method) || (resource && resource.method) || 'GET').toUpperCase();

        // 1. Nativo + Edge Functions -> CapacitorHttp con timeout 25s
        if (native && url && url.indexOf('.supabase.co/functions/v1/') !== -1) {
          try {
            var Http = (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp) || window.CapacitorHttp;
            if (Http && typeof Http.request === 'function') {
              var headers = {};
              if (init && init.headers) {
                if (typeof init.headers.forEach === 'function') {
                  init.headers.forEach(function (v, k) { headers[k] = v; });
                } else if (Array.isArray(init.headers)) {
                  init.headers.forEach(function (pair) { headers[pair[0]] = pair[1]; });
                } else {
                  Object.assign(headers, init.headers);
                }
              }
              headers['Origin'] = 'https://genyoga.studio';
              headers['Referer'] = 'https://genyoga.studio/profile.html';
              if (!headers['Content-Type'] && !headers['content-type']) {
                headers['Content-Type'] = 'application/json';
              }

              var data = init && init.body;
              if (typeof data === 'string') {
                try {
                  data = JSON.parse(data);
                } catch (jsonErr) {
                  data = init && init.body;
                }
              }

              var timeoutMs = 25000;
              var timerId = null;
              var reqPromise = Http.request({
                url: url,
                method: method,
                headers: headers,
                data: data,
                connectTimeout: 15000,
                readTimeout: timeoutMs
              });
              var timeoutPromise = new Promise(function (_, reject) {
                timerId = setTimeout(function () {
                  reject(new Error('Tiempo de espera agotado al conectar con el servidor.'));
                }, timeoutMs);
                if (init && init.signal) {
                  if (init.signal.aborted) {
                    clearTimeout(timerId);
                    reject(new Error('Solicitud cancelada.'));
                    return;
                  }
                  try {
                    init.signal.addEventListener('abort', function () {
                      clearTimeout(timerId);
                      reject(new Error('Solicitud cancelada.'));
                    }, { once: true });
                  } catch (sigErr) { console.warn('[resilient-fetch] abort signal:', sigErr); }
                }
              });

              var res;
              try {
                res = await Promise.race([reqPromise, timeoutPromise]);
              } finally {
                if (timerId) clearTimeout(timerId);
              }

              var responseBody = (res && res.data != null)
                ? (typeof res.data === 'string' ? res.data : JSON.stringify(res.data))
                : '';

              var respHeaders = new Headers();
              if (res && res.headers) {
                Object.keys(res.headers).forEach(function (k) {
                  try { respHeaders.set(k, res.headers[k]); } catch (hdrErr) { console.warn('[resilient-fetch] header skip:', hdrErr); }
                });
              }

              return new Response(responseBody, {
                status: (res && res.status) || 200,
                statusText: String((res && res.status) || 200),
                headers: respHeaders
              });
            }
          } catch (fetchBridgeErr) {
            if (fetchBridgeErr && /Tiempo de espera|cancelada/i.test(String(fetchBridgeErr.message || ''))) {
              throw fetchBridgeErr;
            }
            console.warn('[capacitor-bridge] Native Edge Function CapacitorHttp fallback:', fetchBridgeErr);
          }
        }

        // 2. Peticiones Supabase (Web y Nativo REST/Auth): timeout + reintento SOLO para GET/HEAD
        if (isSupabaseUrl(url)) {
          var isSafeRead = (method === 'GET' || method === 'HEAD');
          var reqTimeoutMs = isSafeRead ? 12000 : 25000;
          var maxAttempts = isSafeRead ? 3 : 1; // Nunca reintentar POST/PATCH/PUT/DELETE

          var lastErr = null;
          for (var attempt = 1; attempt <= maxAttempts; attempt++) {
            var extSig = (init && init.signal) || (typeof resource === 'object' && resource ? resource.signal : null);
            if (extSig && extSig.aborted) {
              throw new Error('Solicitud cancelada.');
            }
            var guard = mergeSignals(extSig, reqTimeoutMs);
            try {
              var nextInit = init ? Object.assign({}, init, { signal: guard.signal }) : { signal: guard.signal };
              var response = await origFetch.call(window, resource, nextInit);
              guard.cancel();

              if (isSafeRead && isRetryableStatus(response.status) && attempt < maxAttempts && navigator.onLine !== false) {
                await sleepMs(attempt === 1 ? 350 : 900);
                continue;
              }
              if (isRetryableStatus(response.status) && navigator.onLine !== false) {
                window.dispatchEvent(new CustomEvent('genyoga:network-error', { detail: { reason: 'http-retryable' } }));
              }
              return response;
            } catch (err) {
              guard.cancel();
              lastErr = guard.didTimeout()
                ? new Error('Tiempo de espera agotado al conectar con el servidor.')
                : err;
              if (isSafeRead && attempt < maxAttempts && navigator.onLine !== false && isRetryableFetchError(lastErr) && (!extSig || !extSig.aborted)) {
                await sleepMs(attempt === 1 ? 350 : 900);
                continue;
              }
              if (navigator.onLine === false || isRetryableFetchError(lastErr)) {
                window.dispatchEvent(new CustomEvent('genyoga:network-error', { detail: { reason: 'fetch' } }));
              }
              throw lastErr;
            }
          }
          throw lastErr;
        }

        return origFetch.apply(this, arguments);
      };
    } catch (e) {
      console.warn('[capacitor-bridge] Could not install resilient fetch wrapper:', e);
    }
  }

  // ---------------------------------------------------------------
  // iOS / touch polish: haptics, keyboard dismiss, scroll chaining
  // ---------------------------------------------------------------
  var gyHapticLastAt = {};
  var gyLastUserGestureAt = 0;
  try {
    document.addEventListener('pointerdown', function () { gyLastUserGestureAt = Date.now(); }, { capture: true, passive: true });
  } catch (e) {}
  window.gyHaptic = function (kind) {
    try {
      var KINDS = { success: 1, error: 1, warning: 1, light: 1, medium: 1, heavy: 1, selection: 1 };
      if (!KINDS[kind]) kind = 'light';
      var Haptics = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics;
      if (Haptics) {
        if ((kind === 'success' || kind === 'error' || kind === 'warning') && typeof Haptics.notificationAsync === 'function') {
          var type = kind === 'success' ? 'SUCCESS' : kind === 'error' ? 'ERROR' : 'WARNING';
          Haptics.notificationAsync({ type: type }).catch(function () {});
          return;
        }
        if (kind === 'selection' && typeof Haptics.selectionAsync === 'function') {
          Haptics.selectionAsync().catch(function () {});
          return;
        }
        if (typeof Haptics.impactAsync === 'function') {
          var style = kind === 'heavy' ? 'HEAVY' : kind === 'medium' ? 'MEDIUM' : 'LIGHT';
          Haptics.impactAsync({ style: style }).catch(function () {});
          return;
        }
      }
      // Fallback web: navigator.vibrate exige activación del usuario;
      // solo vibramos si hubo un gesto reciente (tap/scroll/click).
      if (typeof navigator !== 'undefined' && navigator.vibrate && Date.now() - gyLastUserGestureAt < 4000) {
        navigator.vibrate(kind === 'heavy' ? 35 : kind === 'medium' ? 22 : kind === 'error' ? 40 : 12);
      }
    } catch (e) {}
  };

  function installTouchPolish() {
    // 1) Feedback háptico automático en diálogos SweetAlert2
    //    (cubre Swal.fire y cualquier Toast = Swal.mixin del proyecto).
    try {
      if (typeof MutationObserver === 'function' && window.gyHaptic) {
        var lastSwalHaptic = 0;
        function hapticFromNode(node) {
          try {
            if (!node || node.nodeType !== 1) return;
            var hit = null;
            if (node.classList && (node.classList.contains('swal2-success') || node.classList.contains('swal2-icon-success'))) hit = 'success';
            else if (node.classList && (node.classList.contains('swal2-error') || node.classList.contains('swal2-icon-error'))) hit = 'error';
            else if (node.classList && node.classList.contains('swal2-warning')) hit = 'warning';
            else if (node.querySelector) {
              if (node.querySelector('.swal2-success, .swal2-icon-success')) hit = 'success';
              else if (node.querySelector('.swal2-error, .swal2-icon-error')) hit = 'error';
              else if (node.querySelector('.swal2-warning')) hit = 'warning';
            }
            if (hit) {
              var now = Date.now();
              if (now - lastSwalHaptic > 500) {
                lastSwalHaptic = now;
                window.gyHaptic(hit);
              }
            }
          } catch (e) {}
        }
        var swalObserver = new MutationObserver(function (mutations) {
          for (var i = 0; i < mutations.length; i++) {
            var added = mutations[i].addedNodes;
            for (var j = 0; j < added.length; j++) hapticFromNode(added[j]);
          }
        });
        var startObserver = function () {
          // SweetAlert2 monta .swal2-container como hijo directo de body; evitar subtree:true previene escaneos O(N) en cada render.
          try { swalObserver.observe(document.body || document.documentElement, { childList: true, subtree: false }); } catch (e) {}
        };
        if (document.body) startObserver();
        else document.addEventListener('DOMContentLoaded', startObserver);
      }
    } catch (e) {}

    // 2) Cierre del teclado al tocar fuera de un campo editable o control interactivo.
    //    Nunca dispara blur en botones/enlaces/labels para evitar que el teclado se cierre
    //    antes de completarse el tap y mueva el botón de envío fuera del dedo.
    try {
      var KEYBOARD_IGNORE = 'input, textarea, select, button, a, label, [role="button"], [contenteditable="true"], .flatpickr-calendar, .swal2-input, .flatpickr-monthDropdown-months, option, [data-gy-keep-keyboard]';
      document.addEventListener('pointerdown', function (e) {
        try {
          var t = e.target;
          if (!t || !t.closest || t.closest(KEYBOARD_IGNORE)) return;
          var ae = document.activeElement;
          if (!ae || ae === document.body || ae === document.documentElement) return;
          var tag = ae.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable) {
            ae.blur();
          }
        } catch (err) {}
      }, true);
    } catch (e) {}

    // 3) Scroll chaining: cuando un modal/sheet bloquea el scroll del body
    //    (overflow:hidden inline o clases conocidas), los touchmove que no
    //    nacen dentro de un contenedor desplazable se cancelan para que el
    //    fondo no se mueva ni en iOS.
    try {
      var GY_FAST_SCROLLABLE = '.overflow-y-auto, .overflow-auto, .overflow-scroll, .native-content, .native-sheet-body, .swal2-html-container, .gy-calendar, .modal-content, .profile-table-scroll, .flatpickr-calendar';
      function gyInScroller(el) {
        var node = el;
        var hops = 0;
        while (node && node !== document.body && node !== document.documentElement && hops < 12) {
          try {
            var cs = window.getComputedStyle(node);
            if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1) return true;
          } catch (e) {}
          node = node.parentElement;
          hops++;
        }
        return false;
      }
      function gyScrollLocked() {
        try {
          if (document.body && (document.body.style.overflow === 'hidden' || document.body.style.overflowY === 'hidden')) return true;
          if (document.documentElement && (document.documentElement.style.overflow === 'hidden' || document.documentElement.style.overflowY === 'hidden')) return true;
          if (document.body && (document.body.classList.contains('gy-calendar-open') || document.body.classList.contains('swal2-shown'))) return true;
        } catch (e) {}
        return false;
      }
      document.addEventListener('touchmove', function (e) {
        try {
          if (!gyScrollLocked()) return;
          var t = e.target;
          if (!t) { e.preventDefault(); return; }
          if (t.closest && t.closest(GY_FAST_SCROLLABLE)) return;
          if (gyInScroller(t)) return;
          e.preventDefault();
        } catch (err) {}
      }, { passive: false });
    } catch (e) {}
  }

  function installKeyboardHandler(native) {
    try {
      var isEditable = function (el) {
        if (!el) return false;
        if (el.isContentEditable) return true;
        var tag = el.tagName;
        if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (tag === 'INPUT') {
          var t = (el.type || 'text').toLowerCase();
          return !/^(checkbox|radio|button|submit|reset|file|hidden|image|range)$/.test(t);
        }
        return false;
      };

      var ensureFocusedVisible = function () {
        try {
          var ae = document.activeElement;
          if (!isEditable(ae)) return;
          if (typeof ae.scrollIntoView === 'function') {
            ae.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
          }
          var form = ae.closest ? ae.closest('form, .native-sheet-body') : null;
          if (form) {
            var submitBtn = form.querySelector('button[type="submit"], #native-delete-submit-btn');
            if (submitBtn) {
              var vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
              var btnRect = submitBtn.getBoundingClientRect();
              var inputRect = ae.getBoundingClientRect();
              if (btnRect.bottom > vh - 8 && inputRect.top > 90) {
                var scroller = ae.closest('.native-content, .native-sheet-body, .overflow-y-auto, .modal-content');
                if (scroller) {
                  var delta = Math.min(btnRect.bottom - (vh - 16), inputRect.top - 72);
                  if (delta > 0) scroller.scrollTop += delta;
                }
              }
            }
          }
        } catch (e) {}
      };

      var setKeyboardOpen = function (open, heightPx) {
        if (!document.documentElement) return;
        if (open) {
          document.documentElement.classList.add('gy-keyboard-open');
          if (typeof heightPx === 'number' && heightPx > 0) {
            document.documentElement.style.setProperty('--gy-keyboard-height', heightPx + 'px');
          }
          setTimeout(ensureFocusedVisible, 80);
        } else {
          document.documentElement.classList.remove('gy-keyboard-open');
          document.documentElement.style.removeProperty('--gy-keyboard-height');
        }
      };

      document.addEventListener('focusin', function (e) {
        if (isEditable(e.target)) {
          if (native) setKeyboardOpen(true);
          setTimeout(ensureFocusedVisible, 240);
        }
      }, true);

      document.addEventListener('focusout', function () {
        setTimeout(function () {
          if (!isEditable(document.activeElement)) {
            setKeyboardOpen(false, 0);
          }
        }, 120);
      }, true);

      if (window.visualViewport) {
        var baseHeight = window.innerHeight;
        window.visualViewport.addEventListener('resize', function () {
          try {
            if (!isEditable(document.activeElement)) {
              baseHeight = Math.max(baseHeight, window.innerHeight);
              setKeyboardOpen(false, 0);
              return;
            }
            var vv = window.visualViewport;
            var shrunk = (baseHeight - vv.height) > 120;
            if (shrunk) {
              setKeyboardOpen(true, Math.round(baseHeight - vv.height));
            }
          } catch (e) {}
        });
      }

      var Keyboard = native && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Keyboard;
      if (Keyboard && typeof Keyboard.addListener === 'function') {
        Keyboard.addListener('keyboardWillShow', function (info) {
          setKeyboardOpen(true, info && info.keyboardHeight);
        });
        Keyboard.addListener('keyboardDidShow', function (info) {
          setKeyboardOpen(true, info && info.keyboardHeight);
          setTimeout(ensureFocusedVisible, 40);
        });
        Keyboard.addListener('keyboardWillHide', function () {
          setKeyboardOpen(false, 0);
        });
        Keyboard.addListener('keyboardDidHide', function () {
          setKeyboardOpen(false, 0);
        });
      }
    } catch (e) { console.warn('[capacitor-bridge] keyboard handler skipped:', e); }
  }

  // ---------------------------------------------------------------
  // Notificaciones y recordatorios (iOS APNs + Android FCM/Local)
  // ---------------------------------------------------------------
  var NOTIF_STORAGE = {
    deviceId: 'gy_device_install_id',
    token: 'gy_push_token',
    tokenUser: 'gy_push_token_user',
    optOut: 'gy_notif_user_opt_out',
    primedPrompted: 'gy_notif_primed_prompted',
    scheduledIds: 'gy_scheduled_reminder_ids',
    smartComebackIds: 'gy_scheduled_smart_comeback_ids',
    smartComebackOptOut: 'gy_notif_smart_comeback_opt_out'
  };

  function getOrCreateDeviceInstallId() {
    try {
      var id = localStorage.getItem(NOTIF_STORAGE.deviceId);
      if (id && id.length >= 8) return id;
      id = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? window.crypto.randomUUID()
        : ('gy-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));
      localStorage.setItem(NOTIF_STORAGE.deviceId, id);
      return id;
    } catch (e) {
      return '';
    }
  }

  function hashPositiveInt(str) {
    var s = String(str || '');
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 100000 + ((h >>> 0) % 1900000000);
  }

  function getNotifPlugins(native) {
    var plugins = (native && window.Capacitor && window.Capacitor.Plugins) ? window.Capacitor.Plugins : {};
    return {
      Local: plugins.LocalNotifications || null,
      Push: plugins.PushNotifications || null,
      Native: plugins.GenYogaNotifications || null
    };
  }

  function extractNotificationRoutePayload(rawInput) {
    if (!rawInput || typeof rawInput !== 'object') return null;
    var n = rawInput.notification || rawInput;
    var data = (n && (n.data || n.extra)) || rawInput.data || rawInput.extra || rawInput;
    if (!data || typeof data !== 'object') return null;
    var claseId = data.clase_id || data.class_id || data.claseId || '';
    var reservaId = data.reserva_id || data.booking_id || data.reservaId || '';
    var notifType = String(data.notification_type || data.type || '').toLowerCase();
    var route = String(data.route || data.tab || '').toLowerCase();
    var url = data.url || '';

    if (url && typeof url === 'string' && !route && !claseId) {
      try {
        var parsedUrl = new URL(url, 'https://genyoga.studio');
        if (/perfil|reservas/i.test(parsedUrl.pathname)) route = 'perfil';
        else if (/clases/i.test(parsedUrl.pathname)) route = 'clases';
        claseId = claseId || parsedUrl.searchParams.get('clase') || parsedUrl.searchParams.get('clase_id') || '';
        reservaId = reservaId || parsedUrl.searchParams.get('reserva') || parsedUrl.searchParams.get('reserva_id') || '';
      } catch (e) {}
    }

    if (!route && !claseId && !reservaId && !notifType) return null;

    if (!route) {
      if (notifType === 'class_cancelled' || notifType === 'studio_cancelled' || notifType === 'booking_cancelled' || reservaId) {
        route = 'perfil';
      } else if (claseId) {
        route = 'clase';
      } else if (notifType === 'smart_comeback') {
        route = claseId ? 'clase' : 'clases';
      } else if (notifType === 'studio_update') {
        route = 'clases';
      } else {
        route = 'perfil';
      }
    }

    return {
      route: route,
      claseId: claseId ? String(claseId) : '',
      reservaId: reservaId ? String(reservaId) : '',
      type: notifType || 'class_reminder',
      title: (n && n.title) || data.title || '',
      body: (n && n.body) || data.body || ''
    };
  }

  function dispatchNotificationRoute(payload) {
    if (!payload) return;
    try {
      sessionStorage.setItem('gy_pending_notification_route', JSON.stringify(payload));
    } catch (e) {}
    try {
      window.dispatchEvent(new CustomEvent('genyoga:notification-route', { detail: payload }));
    } catch (e) {}
  }

  function initNotificationBridge(native) {
    var plugins = getNotifPlugins(native);
    var activeSupabase = null;
    var activeUserId = null;
    var pushRegisteredThisSession = false;

    function isOptedOut() {
      try { return localStorage.getItem(NOTIF_STORAGE.optOut) === '1'; } catch (e) { return false; }
    }

    function hasPrimedPromptBeenDismissed() {
      try { return localStorage.getItem(NOTIF_STORAGE.primedPrompted) === '1'; } catch (e) { return false; }
    }

    function markPrimedPromptShown() {
      try { localStorage.setItem(NOTIF_STORAGE.primedPrompted, '1'); } catch (e) {}
    }

    async function ensureChannels() {
      if (!native || !isAndroidNative()) return;
      var en = activeBridgeLang() === 'en';
      var channels = [
        {
          id: 'class_reminders',
          name: en ? 'Class reminders' : 'Recordatorios de clases',
          description: en
            ? 'Upcoming reminders for your booked GEN Yoga classes and workshops.'
            : 'Avisos previos a tus clases y talleres reservados en GEN Yoga.',
          importance: 4,
          visibility: 1,
          vibration: true,
          lights: true,
          lightColor: '#AB593D'
        },
        {
          id: 'studio_updates',
          name: en ? 'Studio updates & cancellations' : 'Cambios o cancelaciones del estudio',
          description: en
            ? 'Important alerts about schedule changes, room updates or cancellations.'
            : 'Avisos urgentes ante cambios de horario, sala o cancelaciones del estudio.',
          importance: 4,
          visibility: 1,
          vibration: true,
          lights: true,
          lightColor: '#AB593D'
        },
        {
          id: 'smart_comeback',
          name: en ? 'Personalized practice nudges' : 'Sugerencias personalizadas de práctica',
          description: en
            ? 'Tailored reminders based on your yoga habits when it has been a while since your last class.'
            : 'Recordatorios adaptados a tus hábitos cuando llevas un tiempo sin venir a clase.',
          importance: 3,
          visibility: 1,
          vibration: false,
          lights: false
        }
      ];
      for (var i = 0; i < channels.length; i++) {
        try {
          if (plugins.Local && typeof plugins.Local.createChannel === 'function') {
            await plugins.Local.createChannel(channels[i]);
          }
          if (plugins.Push && typeof plugins.Push.createChannel === 'function') {
            await plugins.Push.createChannel(channels[i]);
          }
        } catch (e) {}
      }
    }

    async function checkPermissionState() {
      if (!native) return 'unsupported';
      var state = 'unsupported';
      try {
        if (plugins.Push && typeof plugins.Push.checkPermissions === 'function') {
          var res = await plugins.Push.checkPermissions();
          if (res && res.receive) state = res.receive;
        }
      } catch (e) {}
      try {
        if ((state === 'unsupported' || state === 'prompt') && plugins.Local && typeof plugins.Local.checkPermissions === 'function') {
          var lres = await plugins.Local.checkPermissions();
          if (lres && lres.display) {
            if (state === 'unsupported' || lres.display === 'granted' || lres.display === 'denied') {
              state = lres.display;
            }
          }
        }
      } catch (e) {}
      return state;
    }

    async function persistTokenForUser(token, supabaseClient, userId) {
      if (!token || !supabaseClient || !userId || typeof supabaseClient.rpc !== 'function') return false;
      try {
        var platform = isAndroidNative() ? 'android' : 'ios';
        var provider = platform === 'ios' ? 'apns' : 'fcm';
        var deviceId = getOrCreateDeviceInstallId();
        var res = await supabaseClient.rpc('register_push_token', {
          p_token: String(token),
          p_platform: platform,
          p_provider: provider,
          p_device_id: deviceId,
          p_app_version: '18.5'
        });
        if (!res || !res.error) {
          localStorage.setItem(NOTIF_STORAGE.tokenUser, String(userId));
          return true;
        }
      } catch (e) {
        console.warn('[notifications] token bind skipped:', e);
      }
      return false;
    }

    async function registerPushIfReady() {
      if (!native || !plugins.Push || typeof plugins.Push.register !== 'function') return false;
      if (isOptedOut()) return false;
      var perm = await checkPermissionState();
      if (perm !== 'granted') return false;
      if (isAndroidNative() && plugins.Native && typeof plugins.Native.isPushConfigured === 'function') {
        try {
          var cfg = await plugins.Native.isPushConfigured();
          if (!cfg || cfg.configured !== true) {
            // Firebase google-services.json aún no configurado en Android: degradación limpia a recordatorios locales.
            return false;
          }
        } catch (e) {
          return false;
        }
      }
      try {
        if (!pushRegisteredThisSession) {
          await plugins.Push.register();
          pushRegisteredThisSession = true;
        }
        return true;
      } catch (e) {
        console.warn('[notifications] PushNotifications.register skipped:', e);
        return false;
      }
    }

    async function bindUserSession(userId, supabaseClient) {
      activeUserId = userId ? String(userId) : null;
      if (supabaseClient) activeSupabase = supabaseClient;
      if (!activeUserId || !activeSupabase) return false;

      var prevUser = null;
      try { prevUser = localStorage.getItem(NOTIF_STORAGE.tokenUser); } catch (e) {}
      if (prevUser && prevUser !== activeUserId) {
        await cancelAllScheduledReminders();
      }

      if (!native || isOptedOut()) return false;
      var perm = await checkPermissionState();
      if (perm !== 'granted') return false;

      var cachedToken = '';
      try { cachedToken = localStorage.getItem(NOTIF_STORAGE.token) || ''; } catch (e) {}
      if (cachedToken) {
        await persistTokenForUser(cachedToken, activeSupabase, activeUserId);
      }
      await registerPushIfReady();
      return true;
    }

    async function unbindUserSession(supabaseClient) {
      var client = supabaseClient || activeSupabase;
      var cachedToken = '';
      var deviceId = '';
      try {
        cachedToken = localStorage.getItem(NOTIF_STORAGE.token) || '';
        deviceId = localStorage.getItem(NOTIF_STORAGE.deviceId) || '';
      } catch (e) {}

      if (client && typeof client.rpc === 'function' && (cachedToken || deviceId)) {
        try {
          await client.rpc('unregister_push_token', {
            p_token: cachedToken || null,
            p_device_id: deviceId || null
          });
        } catch (e) {
          console.warn('[notifications] unregister_push_token error:', e);
        }
      }

      await cancelAllScheduledReminders();

      if (native && plugins.Push && typeof plugins.Push.unregister === 'function') {
        var canUnreg = true;
        if (isAndroidNative() && plugins.Native && typeof plugins.Native.isPushConfigured === 'function') {
          try {
            var cfg = await plugins.Native.isPushConfigured();
            canUnreg = !!(cfg && cfg.configured === true);
          } catch (e) { canUnreg = false; }
        }
        if (canUnreg) {
          try { await plugins.Push.unregister(); } catch (e) {}
        }
      }
      pushRegisteredThisSession = false;
      activeUserId = null;
      try { localStorage.removeItem(NOTIF_STORAGE.tokenUser); } catch (e) {}
    }

    async function cancelAllScheduledReminders() {
      if (!native || !plugins.Local) return;
      try {
        if (typeof plugins.Local.getPending === 'function' && typeof plugins.Local.cancel === 'function') {
          var pend = await plugins.Local.getPending();
          var list = (pend && Array.isArray(pend.notifications)) ? pend.notifications : [];
          if (list.length > 0) {
            await plugins.Local.cancel({
              notifications: list.map(function (n) { return { id: n.id }; })
            });
          }
        }
      } catch (e) {}
      try { localStorage.removeItem(NOTIF_STORAGE.scheduledIds); } catch (e) {}
      try { localStorage.removeItem(NOTIF_STORAGE.smartComebackIds); } catch (e) {}
    }

    function isSmartComebackOptedOut() {
      try { return localStorage.getItem(NOTIF_STORAGE.smartComebackOptOut) === '1'; } catch (e) { return false; }
    }

    function buildSmartComebackPlan(profile, options) {
      if (!profile || typeof profile !== 'object') return [];
      var opts = options || {};
      var nowMs = typeof opts.nowMs === 'number' && isFinite(opts.nowMs) ? opts.nowMs : Date.now();
      var en = (opts.lang || activeBridgeLang()) === 'en';
      var name = String(profile.primer_nombre || '').trim();
      var nameSuffix = name ? (', ' + name) : '';
      var totalClases = Number(profile.total_clases || 0);
      var soloBienvenida = profile.solo_bienvenida === true;
      var bienvenidaPendiente = profile.tiene_bienvenida_pendiente === true;
      var tieneIlimitado = profile.tiene_ilimitado === true;
      var planMensual = String(profile.plan_mensual_activo || '').trim();
      var bonosDisp = Number(profile.clases_bono_disponibles || 0);
      var diasCad = (profile.dias_caducidad_bono != null && isFinite(Number(profile.dias_caducidad_bono)))
        ? Number(profile.dias_caducidad_bono)
        : null;
      var cadencia = (profile.cadencia_media_dias != null && isFinite(Number(profile.cadencia_media_dias)) && Number(profile.cadencia_media_dias) > 0)
        ? Number(profile.cadencia_media_dias)
        : null;
      var favClase = String(profile.clase_favorita || '').trim();
      var favProf = String(profile.profesor_favorito || '').trim();
      var favDow = (profile.dia_semana_favorito != null && isFinite(Number(profile.dia_semana_favorito)))
        ? Number(profile.dia_semana_favorito)
        : null;
      var favHour = (profile.hora_favorita != null && isFinite(Number(profile.hora_favorita)))
        ? Number(profile.hora_favorita)
        : null;
      var rec = (profile.recomendada && typeof profile.recomendada === 'object') ? profile.recomendada : null;
      var recNombre = rec && rec.nombre ? String(rec.nombre).trim() : (favClase || 'Yoga');
      var recProf = rec && rec.profesor ? String(rec.profesor).trim() : favProf;
      var recClaseId = rec && rec.clase_id ? String(rec.clase_id) : '';

      // 1. Umbral adaptativo según el perfil y cadencia real del alumno
      var thresholdDays = 10;
      var persona = 'habit_comeback';
      if (bienvenidaPendiente && totalClases === 0) {
        persona = 'welcome_unused';
        thresholdDays = 4;
      } else if (soloBienvenida) {
        persona = 'welcome_followup';
        thresholdDays = 5;
      } else if (bonosDisp > 0 && diasCad !== null && diasCad <= 10) {
        persona = 'expiring_credits';
        thresholdDays = 3;
      } else if (tieneIlimitado || planMensual || bonosDisp > 0) {
        persona = 'active_pass';
        thresholdDays = cadencia ? Math.min(14, Math.max(5, Math.round(cadencia * 1.5))) : 7;
      } else if (cadencia) {
        persona = 'habit_comeback';
        thresholdDays = Math.min(21, Math.max(6, Math.round(cadencia * 1.6)));
      }

      // 2. Ancla temporal: si tiene clase futura reservada, el contador arranca DESPUÉS de esa clase
      var anchorMs = nowMs;
      if (profile.tiene_futura && profile.proxima_clase_reservada) {
        var nextMs = Date.parse(profile.proxima_clase_reservada);
        if (isFinite(nextMs) && nextMs > nowMs) anchorMs = nextMs;
      } else if (profile.ultima_clase) {
        var lastMs = Date.parse(profile.ultima_clase);
        if (isFinite(lastMs)) anchorMs = lastMs;
      }

      // Hora respetuosa adaptada a su franja habitual (entre 10:00 y 19:00, nunca de noche)
      var targetHour = 18;
      if (favHour !== null) {
        if (favHour < 13) targetHour = Math.max(10, Math.min(12, favHour));
        else targetHour = Math.max(11, Math.min(19, favHour - 2));
      }

      function adjustToFriendlyHour(ms) {
        var d = new Date(ms);
        d.setHours(targetHour, 15, 0, 0);
        if (d.getTime() < nowMs + 24 * 3600000) {
          d.setDate(d.getDate() + 1);
          d.setHours(targetHour, 15, 0, 0);
        }
        return d.getTime();
      }

      var rawFire1 = Math.max(nowMs + 24 * 3600000, anchorMs + thresholdDays * 86400000);
      var fire1Ms = adjustToFriendlyHour(rawFire1);
      var fire2Ms = adjustToFriendlyHour(fire1Ms + 10 * 86400000);

      var dayNamesEs = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
      var dayNamesEn = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
      var dayLabel = (favDow !== null && favDow >= 0 && favDow <= 6)
        ? (en ? dayNamesEn[favDow] : dayNamesEs[favDow])
        : '';
      var franjaLabel = favHour !== null
        ? (favHour < 14 ? (en ? 'mornings' : 'mañanas') : (en ? 'evenings' : 'tardes'))
        : '';

      // 3. Copy personalizado según persona y hábitos reales
      var msg1 = { title: '', body: '' };
      var msg2 = { title: '', body: '' };

      if (persona === 'welcome_unused') {
        msg1.title = en ? ('Your free welcome class is waiting' + nameSuffix) : ('Tu clase de bienvenida te espera' + nameSuffix);
        msg1.body = en
          ? ('You still have your free welcome session available. Book ' + recNombre + ' and try GEN Yoga.')
          : ('Aún tienes tu clase gratuita disponible. Reserva ' + recNombre + ' y ven a probar GEN Yoga.');
        msg2.title = en ? 'Ready for your first yoga session?' : '¿Te apuntas a tu primera clase?';
        msg2.body = en
          ? ('Your welcome pass is ready whenever you want to join us at GEN Yoga.')
          : ('Tu bono de bienvenida sigue activo para cuando quieras reservar tu primera esterilla.');
      } else if (persona === 'welcome_followup') {
        msg1.title = en ? ('Shall we repeat on the mat' + nameSuffix + '?') : ('¿Repetimos en la esterilla' + nameSuffix + '?');
        msg1.body = en
          ? ('We loved having you in ' + (favClase || 'class') + '. ' + recNombre + (recProf ? ' with ' + recProf : '') + ' has open spots.')
          : ('Nos encantó verte en ' + (favClase || 'tu clase de bienvenida') + '. Tienes ' + recNombre + (recProf ? ' con ' + recProf : '') + ' disponible para volver.');
        msg2.title = en ? ('Keep your practice going' + nameSuffix) : ('Tu momento de calma te espera' + nameSuffix);
        msg2.body = en
          ? ('Reserve your next ' + recNombre + ' session in seconds from the app.')
          : ('Vuelve a reservar tu próxima clase de ' + recNombre + ' en segundos desde la app.');
      } else if (persona === 'expiring_credits') {
        msg1.title = en ? ('Your class credits expire soon' + nameSuffix) : ('Tus clases de bono caducan pronto' + nameSuffix);
        msg1.body = en
          ? ('You have ' + bonosDisp + ' class' + (bonosDisp === 1 ? '' : 'es') + ' left (expires in ' + diasCad + 'd). Book ' + recNombre + ' so you do not lose them.')
          : ('Te quedan ' + bonosDisp + (bonosDisp === 1 ? ' clase' : ' clases') + ' en tu bono (caduca en ' + diasCad + ' días). Reserva ' + recNombre + ' para aprovecharlo.');
        msg2.title = en ? 'Don’t let your classes expire' : 'Aprovecha tus clases disponibles';
        msg2.body = en
          ? ('There are open spots in ' + recNombre + ' this week. Reserve your mat now.')
          : ('Hay plazas abiertas en ' + recNombre + ' esta semana. Reserva tu esterilla ahora.');
      } else if (persona === 'active_pass') {
        if (tieneIlimitado) {
          msg1.title = en ? ('Make the most of your Unlimited Pass' + nameSuffix) : ('Aprovecha tu Mes Ilimitado' + nameSuffix);
          msg1.body = en
            ? ('It has been a few days since your last session. ' + recNombre + (recProf ? ' with ' + recProf : '') + ' is waiting for you.')
            : ('Hace unos días que no pasas por el estudio. ' + recNombre + (recProf ? ' con ' + recProf : '') + ' te espera esta semana.');
        } else if (planMensual) {
          msg1.title = en ? ('Your monthly yoga classes are waiting' + nameSuffix) : ('Tu ritmo semanal de yoga te espera' + nameSuffix);
          msg1.body = en
            ? ('Keep your weekly habit alive with ' + recNombre + (recProf ? ' (' + recProf + ')' : '') + '.')
            : ('Mantén tu rutina esta semana reservando ' + recNombre + (recProf ? ' con ' + recProf : '') + '.');
        } else {
          msg1.title = en ? ('You have ' + bonosDisp + ' class' + (bonosDisp === 1 ? '' : 'es') + ' ready' + nameSuffix) : ('Tienes ' + bonosDisp + (bonosDisp === 1 ? ' clase disponible' : ' clases disponibles') + nameSuffix);
          msg1.body = en
            ? ('Time to get back on the mat? ' + recNombre + (recProf ? ' with ' + recProf : '') + ' has open spots.')
            : ('¿Volvemos a la esterilla? Tienes plazas abiertas en ' + recNombre + (recProf ? ' con ' + recProf : '') + '.');
        }
        msg2.title = en ? ('We miss you at GEN Yoga' + nameSuffix) : ('Te echamos de menos en la esterilla' + nameSuffix);
        msg2.body = en
          ? ('Book your next ' + recNombre + ' session in one tap.')
          : ('Reserva tu próxima clase de ' + recNombre + ' en un toque.');
      } else {
        msg1.title = en ? ('We miss you in ' + recNombre + nameSuffix) : ('Te echamos de menos en ' + recNombre + nameSuffix);
        var habitHintEs = (dayLabel && franjaLabel)
          ? ('Sueles venir los ' + dayLabel + ' por las ' + franjaLabel + '. ')
          : (dayLabel ? ('Sueles practicar los ' + dayLabel + '. ') : '');
        var habitHintEn = (dayLabel && franjaLabel)
          ? ('You usually practice on ' + dayLabel + ' (' + franjaLabel + '). ')
          : (dayLabel ? ('You usually practice on ' + dayLabel + '. ') : '');
        msg1.body = en
          ? (habitHintEn + recNombre + (recProf ? ' with ' + recProf : '') + ' has open spots for you.')
          : (habitHintEs + 'Hay plazas abiertas en ' + recNombre + (recProf ? ' con ' + recProf : '') + ' para retomar tu práctica.');
        msg2.title = en ? ('Time to reconnect on the mat' + nameSuffix) : ('Vuelve a tu momento de yoga' + nameSuffix);
        msg2.body = en
          ? ('Check this week’s schedule and reserve your favorite class at GEN Yoga.')
          : ('Consulta los horarios de esta semana y reserva tu clase favorita en GEN Yoga.');
      }

      var uid = String(profile.user_id || activeUserId || 'me');
      return [
        {
          id: hashPositiveInt('smart_comeback:1:' + uid),
          title: msg1.title,
          body: msg1.body,
          channelId: 'smart_comeback',
          smallIcon: 'ic_stat_genyoga',
          iconColor: '#AB593D',
          isExactNotification: false,
          schedule: { at: new Date(fire1Ms), allowWhileIdle: true },
          extra: {
            route: recClaseId ? 'clase' : 'clases',
            tab: 'clases',
            clase_id: recClaseId,
            notification_type: 'smart_comeback',
            persona: persona,
            step: 1
          }
        },
        {
          id: hashPositiveInt('smart_comeback:2:' + uid),
          title: msg2.title,
          body: msg2.body,
          channelId: 'smart_comeback',
          smallIcon: 'ic_stat_genyoga',
          iconColor: '#AB593D',
          isExactNotification: false,
          schedule: { at: new Date(fire2Ms), allowWhileIdle: true },
          extra: {
            route: 'clases',
            tab: 'clases',
            clase_id: '',
            notification_type: 'smart_comeback',
            persona: persona,
            step: 2
          }
        }
      ];
    }

    async function cancelSmartComebackReminders() {
      if (!native || !plugins.Local) return;
      try {
        var prevRaw = localStorage.getItem(NOTIF_STORAGE.smartComebackIds);
        var prevIds = prevRaw ? JSON.parse(prevRaw) : [];
        if (Array.isArray(prevIds) && prevIds.length > 0 && typeof plugins.Local.cancel === 'function') {
          await plugins.Local.cancel({
            notifications: prevIds.map(function (id) { return { id: Number(id) }; })
          });
        }
      } catch (e) {}
      try { localStorage.removeItem(NOTIF_STORAGE.smartComebackIds); } catch (e) {}
    }

    async function syncSmartComebackReminders(profile) {
      if (!native || !plugins.Local || typeof plugins.Local.schedule !== 'function') {
        return { scheduled: 0, reason: 'not_native' };
      }
      if (isOptedOut() || isSmartComebackOptedOut()) {
        await cancelSmartComebackReminders();
        return { scheduled: 0, reason: 'opted_out' };
      }
      var perm = await checkPermissionState();
      if (perm !== 'granted') return { scheduled: 0, reason: 'no_permission' };

      await cancelSmartComebackReminders();
      var plan = buildSmartComebackPlan(profile);
      if (!plan || plan.length === 0) return { scheduled: 0, reason: 'empty_plan' };

      try {
        await ensureChannels();
        await plugins.Local.schedule({ notifications: plan });
        localStorage.setItem(NOTIF_STORAGE.smartComebackIds, JSON.stringify(plan.map(function (n) { return n.id; })));
        return { scheduled: plan.length, persona: plan[0].extra.persona, firstAt: plan[0].schedule.at.toISOString() };
      } catch (e) {
        console.warn('[notifications] smart comeback schedule failed:', e);
        return { scheduled: 0, reason: 'error' };
      }
    }

    async function setSmartComebackOptOut(optOut) {
      try {
        if (optOut) localStorage.setItem(NOTIF_STORAGE.smartComebackOptOut, '1');
        else localStorage.removeItem(NOTIF_STORAGE.smartComebackOptOut);
      } catch (e) {}
      if (optOut) await cancelSmartComebackReminders();
      return { smartComebackEnabled: !optOut };
    }

    async function syncClassReminders(reservations) {
      if (!native || !plugins.Local || typeof plugins.Local.schedule !== 'function') return { scheduled: 0 };
      if (isOptedOut()) {
        await cancelAllScheduledReminders();
        return { scheduled: 0 };
      }
      // Nunca invocar schedule() sin permiso ya concedido (evita prompt automático inesperado).
      var perm = await checkPermissionState();
      if (perm !== 'granted') return { scheduled: 0 };

      var en = activeBridgeLang() === 'en';
      var list = Array.isArray(reservations) ? reservations : [];
      var now = Date.now();
      var desired = [];
      var desiredIds = {};

      for (var i = 0; i < list.length; i++) {
        var res = list[i] || {};
        var cl = res.clases || {};
        var startMs = Date.parse(cl.fecha_inicio || '');
        if (!isFinite(startMs) || startMs <= now + 10 * 60 * 1000) continue;

        // Recordatorio 2 horas antes (si queda más de 2h + 5min; si falta entre 35min y 2h, 30min antes).
        var leadMs = 2 * 3600000;
        var fireAtMs = startMs - leadMs;
        var leadLabel = en ? 'in 2 hours' : 'en 2 horas';
        if (fireAtMs <= now + 5 * 60 * 1000) {
          fireAtMs = startMs - 30 * 60 * 1000;
          leadLabel = en ? 'in 30 minutes' : 'en 30 minutos';
        }
        if (fireAtMs <= now + 3 * 60 * 1000) continue;

        var id = hashPositiveInt('res:' + (res.id || cl.id || i));
        desiredIds[id] = true;

        var className = cl.nombre || 'Yoga';
        var horaText = '';
        try {
          horaText = new Date(startMs).toLocaleTimeString(en ? 'en-GB' : 'es-ES', {
            timeZone: 'Europe/Madrid',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          });
        } catch (e) {}

        desired.push({
          id: id,
          title: en ? ('Class reminder: ' + className) : ('Recordatorio: ' + className),
          body: en
            ? ('Your session starts ' + leadLabel + (horaText ? ' (' + horaText + ')' : '') + ' at GEN Yoga.')
            : ('Tu clase empieza ' + leadLabel + (horaText ? ' (' + horaText + ' h)' : '') + ' en GEN Yoga.'),
          channelId: 'class_reminders',
          smallIcon: 'ic_stat_genyoga',
          iconColor: '#AB593D',
          isExactNotification: false,
          schedule: {
            at: new Date(fireAtMs),
            allowWhileIdle: true
          },
          extra: {
            route: 'clase',
            tab: 'clases',
            clase_id: String(cl.id || res.clase_id || ''),
            reserva_id: String(res.id || ''),
            notification_type: 'class_reminder'
          }
        });
      }

      try {
        var prevRaw = localStorage.getItem(NOTIF_STORAGE.scheduledIds);
        var prevIds = prevRaw ? JSON.parse(prevRaw) : [];
        var stale = [];
        if (Array.isArray(prevIds)) {
          for (var j = 0; j < prevIds.length; j++) {
            if (!desiredIds[prevIds[j]]) stale.push({ id: prevIds[j] });
          }
        }
        if (stale.length > 0 && typeof plugins.Local.cancel === 'function') {
          await plugins.Local.cancel({ notifications: stale });
        }
      } catch (e) {}

      if (desired.length > 0) {
        try {
          await ensureChannels();
          await plugins.Local.schedule({ notifications: desired });
          localStorage.setItem(NOTIF_STORAGE.scheduledIds, JSON.stringify(Object.keys(desiredIds).map(Number)));
        } catch (e) {
          console.warn('[notifications] local schedule failed:', e);
        }
      } else {
        try { localStorage.removeItem(NOTIF_STORAGE.scheduledIds); } catch (e) {}
      }

      return { scheduled: desired.length };
    }

    async function requestWithPriming(options) {
      var opts = options || {};
      if (!native) return { status: 'unsupported', enabled: false };
      if (opts.supabase) activeSupabase = opts.supabase;
      if (opts.userId) activeUserId = String(opts.userId);

      try { localStorage.removeItem(NOTIF_STORAGE.optOut); } catch (e) {}
      await ensureChannels();

      var status = await checkPermissionState();
      if (status !== 'granted' && status !== 'denied') {
        try {
          if (plugins.Push && typeof plugins.Push.requestPermissions === 'function') {
            var pRes = await plugins.Push.requestPermissions();
            if (pRes && pRes.receive) status = pRes.receive;
          }
          if (status !== 'granted' && plugins.Local && typeof plugins.Local.requestPermissions === 'function') {
            var lRes = await plugins.Local.requestPermissions();
            if (lRes && lRes.display) status = lRes.display;
          }
        } catch (e) {
          console.warn('[notifications] requestPermissions error:', e);
        }
      }

      markPrimedPromptShown();

      if (status === 'granted') {
        await registerPushIfReady();
        if (activeSupabase && activeUserId) {
          await bindUserSession(activeUserId, activeSupabase);
        }
        if (Array.isArray(opts.reservations)) {
          await syncClassReminders(opts.reservations);
        }
        return { status: 'granted', enabled: true };
      }

      return { status: status, enabled: false };
    }

    async function setOptOut(optOut, options) {
      var opts = options || {};
      if (opts.supabase) activeSupabase = opts.supabase;
      if (opts.userId) activeUserId = String(opts.userId);
      if (optOut) {
        try { localStorage.setItem(NOTIF_STORAGE.optOut, '1'); } catch (e) {}
        await unbindUserSession(activeSupabase);
        return { status: await checkPermissionState(), enabled: false, optedOut: true };
      }
      return await requestWithPriming(opts);
    }

    async function shouldOfferPrimingAfterBooking() {
      if (!native || isOptedOut() || hasPrimedPromptBeenDismissed()) return false;
      var perm = await checkPermissionState();
      return perm === 'prompt' || perm === 'prompt-with-rationale';
    }

    async function getSummaryState() {
      var perm = await checkPermissionState();
      var optedOut = isOptedOut();
      return {
        supported: native && !!(plugins.Local || plugins.Push),
        permission: perm,
        optedOut: optedOut,
        effectiveEnabled: perm === 'granted' && !optedOut
      };
    }

    async function openNotificationSettings() {
      if (!native) return false;
      if (isAndroidNative() && plugins.Native && typeof plugins.Native.openNotificationSettings === 'function') {
        try {
          await plugins.Native.openNotificationSettings();
          return true;
        } catch (e) {}
      }
      openExternal('app-settings:');
      return true;
    }

    if (native) {
      ensureChannels().catch(function () {});

      if (plugins.Push && typeof plugins.Push.addListener === 'function') {
        plugins.Push.addListener('registration', function (token) {
          var val = token && token.value ? String(token.value) : '';
          if (!val) return;
          try { localStorage.setItem(NOTIF_STORAGE.token, val); } catch (e) {}
          if (activeSupabase && activeUserId && !isOptedOut()) {
            persistTokenForUser(val, activeSupabase, activeUserId);
          }
        });
        plugins.Push.addListener('registrationError', function (err) {
          console.warn('[notifications] push registration unavailable:', err && err.error ? err.error : err);
        });
        plugins.Push.addListener('pushNotificationActionPerformed', function (event) {
          var payload = extractNotificationRoutePayload(event);
          if (payload) dispatchNotificationRoute(payload);
        });
      }

      if (plugins.Local && typeof plugins.Local.addListener === 'function') {
        plugins.Local.addListener('localNotificationActionPerformed', function (event) {
          var payload = extractNotificationRoutePayload(event);
          if (payload) dispatchNotificationRoute(payload);
        });
      }

      if (plugins.Native && typeof plugins.Native.addListener === 'function') {
        plugins.Native.addListener('notificationRouteIntent', function (data) {
          var payload = extractNotificationRoutePayload({ data: data });
          if (payload) dispatchNotificationRoute(payload);
        });
      }

      if (plugins.Native && typeof plugins.Native.consumeInitialNotificationData === 'function') {
        plugins.Native.consumeInitialNotificationData().then(function (res) {
          if (res && res.data) {
            var payload = extractNotificationRoutePayload({ data: res.data });
            if (payload) dispatchNotificationRoute(payload);
          }
        }).catch(function () {});
      }
    }

    return {
      checkPermissionState: checkPermissionState,
      getSummaryState: getSummaryState,
      requestWithPriming: requestWithPriming,
      setOptOut: setOptOut,
      markPrimedPromptShown: markPrimedPromptShown,
      shouldOfferPrimingAfterBooking: shouldOfferPrimingAfterBooking,
      bindUserSession: bindUserSession,
      unbindUserSession: unbindUserSession,
      syncClassReminders: syncClassReminders,
      buildSmartComebackPlan: buildSmartComebackPlan,
      syncSmartComebackReminders: syncSmartComebackReminders,
      cancelSmartComebackReminders: cancelSmartComebackReminders,
      setSmartComebackOptOut: setSmartComebackOptOut,
      cancelAllScheduledReminders: cancelAllScheduledReminders,
      openNotificationSettings: openNotificationSettings,
      consumePendingRoute: function () {
        try {
          var raw = sessionStorage.getItem('gy_pending_notification_route');
          if (!raw) return null;
          sessionStorage.removeItem('gy_pending_notification_route');
          return JSON.parse(raw);
        } catch (e) { return null; }
      }
    };
  }

  // ---------------------------------------------------------------
  // Observabilidad en producción (Privacidad estricta + Zero-Crash)
  // ---------------------------------------------------------------
  function initObservabilityBridge(native) {
    var SUPA_RPC_URL = 'https://jkjifmrrlyncuwpjhxvk.supabase.co/rest/v1/rpc/report_app_telemetry';
    var SUPA_ANON_KEY = 'sb_publishable_xnIELom1ouXaBDJNYaWDAQ_VJNjlnIK';
    var QUEUE_KEY = 'gy_telemetry_offline_queue';
    var MAX_EVENTS_PER_SESSION = 18;
    var DEDUPE_MS = 15000;
    var sentCount = 0;
    var lastEventAt = {};
    var coldStartReported = false;
    var sessionAnonId = (function () {
      try {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') return 'gy-' + window.crypto.randomUUID();
      } catch (e) {}
      return 'gy-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
    })();

    var metaVer = '';
    try {
      var m = document.querySelector('meta[name="application-version"]');
      if (m && m.getAttribute('content')) metaVer = String(m.getAttribute('content')).trim();
    } catch (e) {}

    var diagnosticsCache = {
      platform: native ? (isAndroidNative() ? 'Android' : 'iOS') : 'Web',
      platformKey: native ? (isAndroidNative() ? 'android' : 'ios') : 'web',
      version: metaVer || '18.5',
      build: 289,
      osVersion: '',
      ready: false
    };

    function formatDiagnosticsLabel(d) {
      var info = d || diagnosticsCache;
      return 'v' + (info.version || '18.5') + ' (build ' + (info.build || '289') + ') · ' + (info.platform || 'Web');
    }

    function sanitizePII(raw, maxLen) {
      if (raw === null || raw === undefined) return '';
      var s = String(raw);
      if (!s) return '';
      // Enmascarado estricto: emails, tokens JWT/Bearer, claves Stripe, tarjetas, contraseñas y teléfonos.
      s = s.replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/gi, '[redacted-email]');
      s = s.replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [redacted]');
      s = s.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-jwt]');
      s = s.replace(/\b(sk|pk|rk|whsec|cs)_(live|test)_[A-Za-z0-9]+/g, '[redacted-key]');
      s = s.replace(/\b(?:\d[ -]?){13,19}\b/g, '[redacted-pan]');
      s = s.replace(/(password|pwd|pass|secret|token|apikey|cvv|cvc)\s*[:=]\s*[^\s,;\}&]+/gi, '$1=[redacted]');
      s = s.replace(/(?:\+?\d[\d \-]{7,13}\d)/g, '[redacted-phone]');
      s = s.replace(/\s+/g, ' ').trim();
      if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
      return s;
    }

    function sanitizeContext(ctx) {
      var allowed = { action: 1, code: 1, http_status: 1, tab: 1, online: 1, is_native: 1, os_version: 1, source: 1 };
      var out = {};
      if (!ctx || typeof ctx !== 'object') return out;
      try {
        Object.keys(ctx).forEach(function (k) {
          if (!allowed[k]) return;
          var v = ctx[k];
          if (v === null || v === undefined || v === '') return;
          out[k] = typeof v === 'boolean' ? v : sanitizePII(String(v), 120);
        });
      } catch (e) {}
      if (out.is_native === undefined) out.is_native = !!native;
      if (out.online === undefined) out.online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
      if (!out.os_version && diagnosticsCache.osVersion) out.os_version = diagnosticsCache.osVersion;
      return out;
    }

    function currentScreenName() {
      try {
        var activeTab = document.querySelector('.native-tabbar button.on');
        if (activeTab && activeTab.id) return activeTab.id.replace('tab-btn-', '');
        var sheetOpen = document.querySelector('.open[id^="native-"]');
        if (sheetOpen && sheetOpen.id) return sheetOpen.id;
        return (window.location.pathname || 'index.html').split('/').pop() || 'index.html';
      } catch (e) {
        return 'app';
      }
    }

    function enqueueOffline(payload) {
      try {
        var raw = localStorage.getItem(QUEUE_KEY);
        var arr = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(arr)) arr = [];
        arr.push(payload);
        if (arr.length > 6) arr = arr.slice(arr.length - 6);
        localStorage.setItem(QUEUE_KEY, JSON.stringify(arr));
      } catch (e) {}
    }

    async function sendTelemetryPayload(payload, fromQueue) {
      if (!rawFetch) return false;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!fromQueue) enqueueOffline(payload);
        return false;
      }
      try {
        var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        var tid = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 4500) : null;
        var res = await rawFetch(SUPA_RPC_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': SUPA_ANON_KEY
          },
          body: JSON.stringify(payload),
          keepalive: true,
          signal: ctrl ? ctrl.signal : undefined
        });
        if (tid) clearTimeout(tid);
        if (!res || !res.ok) {
          if (!fromQueue && res && res.status >= 500) enqueueOffline(payload);
          return false;
        }
        return true;
      } catch (e) {
        if (!fromQueue) enqueueOffline(payload);
        return false;
      }
    }

    function flushOfflineQueue() {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        var raw = localStorage.getItem(QUEUE_KEY);
        if (!raw) return;
        var arr = JSON.parse(raw);
        if (!Array.isArray(arr) || arr.length === 0) {
          localStorage.removeItem(QUEUE_KEY);
          return;
        }
        localStorage.removeItem(QUEUE_KEY);
        arr.slice(0, 6).forEach(function (item, idx) {
          setTimeout(function () { void sendTelemetryPayload(item, true); }, idx * 250);
        });
      } catch (e) {}
    }

    function report(eventType, opts) {
      try {
        if (!eventType || sentCount >= MAX_EVENTS_PER_SESSION) return;
        var o = opts || {};
        var errName = sanitizePII(o.errorName || '', 80);
        var screen = sanitizePII(o.screen || currentScreenName(), 48);
        var dedupeKey = eventType + '|' + errName + '|' + screen;
        var now = Date.now();
        if (eventType !== 'cold_start' && lastEventAt[dedupeKey] && (now - lastEventAt[dedupeKey]) < DEDUPE_MS) {
          return;
        }
        lastEventAt[dedupeKey] = now;
        sentCount++;

        var payload = {
          p_event_type: String(eventType),
          p_severity: o.severity || (eventType === 'cold_start' ? 'info' : 'error'),
          p_platform: diagnosticsCache.platformKey || 'web',
          p_app_version: String(diagnosticsCache.version || '18.5'),
          p_build_number: Number(diagnosticsCache.build) || 289,
          p_screen: screen || null,
          p_error_name: errName || null,
          p_error_message: sanitizePII(o.message || '', 300) || null,
          p_error_stack: sanitizePII(o.stack || '', 900) || null,
          p_duration_ms: (typeof o.durationMs === 'number' && isFinite(o.durationMs)) ? Math.round(o.durationMs) : null,
          p_context: sanitizeContext(o.context),
          p_session_anon_id: sessionAnonId
        };

        // Diferir envío fuera del tick síncrono actual para no impactar render ni teclado.
        setTimeout(function () { void sendTelemetryPayload(payload, false); }, 0);
      } catch (e) { /* telemetría siempre silenciosa */ }
    }

    function captureError(eventType, err, context) {
      var name = 'Error';
      var message = '';
      var stack = '';
      if (err && typeof err === 'object') {
        name = err.name || err.code || 'Error';
        message = err.message || String(err);
        stack = err.stack || '';
      } else {
        message = String(err || 'Unknown error');
      }
      var mergedCtx = Object.assign({}, context || {});
      if (err && typeof err === 'object' && (err.code || err.status)) {
        if (err.code) mergedCtx.code = String(err.code);
        if (err.status) mergedCtx.http_status = String(err.status);
      }
      report(eventType || 'js_error', {
        severity: 'error',
        errorName: name,
        message: message,
        stack: stack,
        context: mergedCtx
      });
    }

    function markColdStartReady() {
      if (coldStartReported) return;
      coldStartReported = true;
      var now = (typeof performance !== 'undefined' && typeof performance.now === 'function')
        ? performance.now()
        : Date.now();
      var dur = Math.max(0, Math.round(now - GY_BOOT_START_MS));
      report('cold_start', {
        severity: 'info',
        screen: 'home',
        durationMs: dur,
        context: { source: 'dom_ready_parallel' }
      });
    }

    async function refreshNativeDiagnostics() {
      try {
        var plugins = (native && window.Capacitor && window.Capacitor.Plugins) ? window.Capacitor.Plugins : {};
        if (plugins.GenYogaNotifications && typeof plugins.GenYogaNotifications.getAppDiagnosticsInfo === 'function') {
          var d = await plugins.GenYogaNotifications.getAppDiagnosticsInfo();
          if (d) {
            if (d.version) diagnosticsCache.version = String(d.version);
            if (d.build) diagnosticsCache.build = Number(d.build) || diagnosticsCache.build;
            if (d.osVersion) diagnosticsCache.osVersion = String(d.osVersion);
          }
        }
        if (plugins.App && typeof plugins.App.getInfo === 'function') {
          var info = await plugins.App.getInfo();
          if (info) {
            if (info.version) diagnosticsCache.version = String(info.version);
            if (info.build) diagnosticsCache.build = Number(info.build) || diagnosticsCache.build;
          }
        }
        diagnosticsCache.ready = true;
      } catch (e) {}
    }

    function openSupportEmail(lang) {
      var isEn = (lang || activeBridgeLang()) === 'en';
      var d = diagnosticsCache;
      var subject = isEn
        ? 'Support · GEN Yoga App (' + formatDiagnosticsLabel(d) + ')'
        : 'Soporte · App GEN Yoga (' + formatDiagnosticsLabel(d) + ')';
      var bodyLines = isEn ? [
        'Hi GEN Yoga team,',
        '',
        'Describe your question or issue here:',
        '',
        '---',
        'Technical reference (no personal data):',
        'App: ' + formatDiagnosticsLabel(d),
        d.osVersion ? ('OS: ' + d.osVersion) : '',
        'Screen: ' + currentScreenName(),
        'Connection: ' + (navigator.onLine === false ? 'Offline' : 'Online')
      ] : [
        'Hola equipo de GEN Yoga,',
        '',
        'Cuéntanos aquí tu consulta o lo que ha ocurrido:',
        '',
        '---',
        'Información técnica (sin datos personales):',
        'App: ' + formatDiagnosticsLabel(d),
        d.osVersion ? ('Sistema: ' + d.osVersion) : '',
        'Pantalla: ' + currentScreenName(),
        'Conexión: ' + (navigator.onLine === false ? 'Sin red' : 'Conectado')
      ];
      var mailUrl = 'mailto:hola@genyoga.studio?subject=' + encodeURIComponent(subject) +
        '&body=' + encodeURIComponent(bodyLines.filter(function (l) { return l !== ''; }).join('\n'));
      openExternal(mailUrl);
    }

    function openSupportWhatsApp(lang) {
      var isEn = (lang || activeBridgeLang()) === 'en';
      var d = diagnosticsCache;
      var msg = isEn
        ? ('Hi GEN Yoga, I need help with the app [' + formatDiagnosticsLabel(d) + '].')
        : ('Hola GEN Yoga, necesito ayuda desde la app [' + formatDiagnosticsLabel(d) + '].');
      openExternal('https://wa.me/34624435679?text=' + encodeURIComponent(msg));
    }

    // Monitorización pasiva de bloqueos del hilo principal (>100ms) para detectar regresiones de ANR
    try {
      if (typeof PerformanceObserver === 'function') {
        var longTaskReports = 0;
        var po = new PerformanceObserver(function (list) {
          try {
            var entries = list.getEntries ? list.getEntries() : [];
            for (var i = 0; i < entries.length; i++) {
              var dur = Math.round(entries[i].duration || 0);
              if (dur >= 120 && longTaskReports < 2) {
                longTaskReports++;
                report('long_task', {
                  severity: dur >= 500 ? 'warn' : 'info',
                  durationMs: dur,
                  message: 'Main thread task ' + dur + 'ms',
                  context: { source: 'longtask_observer' }
                });
              }
            }
          } catch (e) {}
        });
        po.observe({ entryTypes: ['longtask'] });
      }
    } catch (e) {}

    // Sincronización diferida (fuera de arranque crítico): breadcrumbs nativos + cola offline
    var scheduleDeferredSync = function () {
      refreshNativeDiagnostics();
      flushOfflineQueue();
      try {
        var plugins = (native && window.Capacitor && window.Capacitor.Plugins) ? window.Capacitor.Plugins : {};
        if (plugins.GenYogaNotifications && typeof plugins.GenYogaNotifications.consumePendingCrashBreadcrumbs === 'function') {
          plugins.GenYogaNotifications.consumePendingCrashBreadcrumbs().then(function (res) {
            var evs = (res && Array.isArray(res.events)) ? res.events : [];
            evs.forEach(function (ev) {
              report(ev.event_type || 'native_crash', {
                severity: 'fatal',
                screen: 'native_runtime',
                errorName: ev.error_name || 'NativeException',
                message: ev.error_message || 'Previous session native crash',
                context: { os_version: ev.os_version || diagnosticsCache.osVersion || '', source: 'android_breadcrumb' }
              });
            });
          }).catch(function () {});
        }
      } catch (e) {}
    };

    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback(scheduleDeferredSync, { timeout: 2500 });
    } else {
      setTimeout(scheduleDeferredSync, 1200);
    }

    window.addEventListener('online', flushOfflineQueue);
    window.addEventListener('genyoga:network-restored', flushOfflineQueue);

    return {
      report: report,
      captureError: captureError,
      markColdStartReady: markColdStartReady,
      sanitizePII: sanitizePII,
      getDiagnostics: function () {
        return Object.assign({}, diagnosticsCache, { label: formatDiagnosticsLabel(diagnosticsCache) });
      },
      refreshDiagnostics: refreshNativeDiagnostics,
      openSupportEmail: openSupportEmail,
      openSupportWhatsApp: openSupportWhatsApp
    };
  }

  // ---------------------------------------------------------------
  // Control de versión remota y modo mantenimiento (Android / iOS)
  // ---------------------------------------------------------------
  function initRemoteConfigBridge(native) {
    var REMOTE_RPC_URL = 'https://jkjifmrrlyncuwpjhxvk.supabase.co/rest/v1/rpc/get_app_remote_config';
    var REMOTE_ANON_KEY = 'sb_publishable_xnIELom1ouXaBDJNYaWDAQ_VJNjlnIK';
    var CACHE_KEY = 'gy_remote_config_cache_v1';
    var DISMISSED_VER_KEY = 'gy_soft_update_dismissed_ver';
    var SESSION_SHOWN_KEY = 'gy_soft_update_shown_session';
    var CACHE_TTL_MS = 10 * 60 * 1000;
    var REFRESH_MIN_INTERVAL_MS = 90 * 1000;
    var FETCH_TIMEOUT_MS = 2500;

    var lastCheckAt = 0;
    var currentEvaluation = { state: 'normal' };

    function parseSemver(raw) {
      if (raw === null || raw === undefined) return null;
      var cleaned = String(raw).trim().replace(/^v/i, '');
      if (!/^\d+(?:\.\d+){0,2}$/.test(cleaned)) return null;
      var parts = cleaned.split('.').map(function (n) { return parseInt(n, 10); });
      while (parts.length < 3) parts.push(0);
      return parts;
    }

    function compareVersions(a, b) {
      var pa = parseSemver(a);
      var pb = parseSemver(b);
      if (!pa || !pb) return null;
      for (var i = 0; i < 3; i++) {
        if (pa[i] < pb[i]) return -1;
        if (pa[i] > pb[i]) return 1;
      }
      return 0;
    }

    function getPlatformKey() {
      if (!native) return 'web';
      return isAndroidNative() ? 'android' : 'ios';
    }

    function getInstalledVersion() {
      try {
        if (window.gyTelemetry && typeof window.gyTelemetry.getDiagnostics === 'function') {
          var diag = window.gyTelemetry.getDiagnostics();
          if (diag && diag.version) return String(diag.version);
        }
      } catch (e) {}
      try {
        var meta = document.querySelector('meta[name="application-version"]');
        if (meta && meta.getAttribute('content')) return String(meta.getAttribute('content')).trim();
      } catch (e) {}
      return '18.5';
    }

    function defaultStoreUrl(platformKey) {
      if (platformKey === 'android') return 'https://play.google.com/store/apps/details?id=gen.yoga.app';
      if (platformKey === 'ios') return 'https://apps.apple.com/es/app/genyoga';
      return 'https://genyoga.studio';
    }

    function pickMaintenanceMessage(cfg, lang) {
      var isEn = (lang || activeBridgeLang()) === 'en';
      var msg = cfg && cfg.maintenance_message;
      if (msg && typeof msg === 'object') {
        var picked = isEn ? (msg.en || msg.es) : (msg.es || msg.en);
        if (picked && String(picked).trim()) return String(picked).trim();
      } else if (typeof msg === 'string' && msg.trim()) {
        return msg.trim();
      }
      return isEn
        ? 'We are performing brief maintenance on GEN Yoga. Please try again in a few minutes.'
        : 'Estamos realizando mejoras en GEN Yoga para cuidarte mejor. Vuelve a intentarlo en unos minutos.';
    }

    function readCache(platformKey) {
      try {
        var raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        var parsed = JSON.parse(raw);
        if (!parsed || parsed.platform !== platformKey || !parsed.config) return null;
        if ((Date.now() - Number(parsed.fetchedAt || 0)) > CACHE_TTL_MS) return null;
        return parsed.config;
      } catch (e) {
        return null;
      }
    }

    function writeCache(platformKey, config) {
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
          platform: platformKey,
          config: config,
          fetchedAt: Date.now()
        }));
      } catch (e) {}
    }

    function isSoftUpdateDismissed(latestVersion) {
      try {
        if (sessionStorage.getItem(SESSION_SHOWN_KEY) === '1') return true;
        if (latestVersion && localStorage.getItem(DISMISSED_VER_KEY) === String(latestVersion)) return true;
      } catch (e) {}
      return false;
    }

    function markSoftUpdateDismissed(latestVersion) {
      try {
        sessionStorage.setItem(SESSION_SHOWN_KEY, '1');
        if (latestVersion) localStorage.setItem(DISMISSED_VER_KEY, String(latestVersion));
      } catch (e) {}
    }

    function evaluatePolicy(config, installedVer, options) {
      var opts = options || {};
      var cfg = config || {};
      var plat = String(cfg.platform || getPlatformKey()).toLowerCase();
      var installed = String(installedVer || getInstalledVersion());
      var storeUrl = String(cfg.store_url || defaultStoreUrl(plat));
      var lang = opts.lang || activeBridgeLang();

      if (cfg.maintenance_mode === true) {
        return {
          state: 'maintenance',
          platform: plat,
          installedVersion: installed,
          latestVersion: cfg.latest_version || installed,
          minSupportedVersion: cfg.min_supported_version || installed,
          maintenanceMessage: pickMaintenanceMessage(cfg, lang),
          storeUrl: storeUrl
        };
      }

      var checkUpdates = opts.forceVersionCheck !== undefined ? !!opts.forceVersionCheck : !!native;
      if (checkUpdates && cfg.min_supported_version) {
        var cmpMin = compareVersions(installed, cfg.min_supported_version);
        if (cmpMin !== null && cmpMin < 0) {
          return {
            state: 'hard_update',
            platform: plat,
            installedVersion: installed,
            minSupportedVersion: String(cfg.min_supported_version),
            latestVersion: String(cfg.latest_version || cfg.min_supported_version),
            storeUrl: storeUrl
          };
        }
      }

      if (checkUpdates && cfg.latest_version) {
        var cmpLatest = compareVersions(installed, cfg.latest_version);
        if (cmpLatest !== null && cmpLatest < 0) {
          return {
            state: 'soft_update',
            platform: plat,
            installedVersion: installed,
            latestVersion: String(cfg.latest_version),
            minSupportedVersion: String(cfg.min_supported_version || ''),
            storeUrl: storeUrl,
            dismissed: opts.ignoreDismissal ? false : isSoftUpdateDismissed(cfg.latest_version)
          };
        }
      }

      return {
        state: 'normal',
        platform: plat,
        installedVersion: installed,
        latestVersion: String(cfg.latest_version || installed),
        minSupportedVersion: String(cfg.min_supported_version || ''),
        storeUrl: storeUrl
      };
    }

    function hideBlockingOverlay() {
      var el = document.getElementById('gy-remote-blocking-overlay');
      if (el) el.style.display = 'none';
    }

    function hideSoftBanner() {
      var b = document.getElementById('gy-soft-update-banner');
      if (b) b.style.display = 'none';
    }

    function showBlockingOverlay(evalRes) {
      hideSoftBanner();
      var en = activeBridgeLang() === 'en';
      var isMaint = evalRes.state === 'maintenance';
      var el = document.getElementById('gy-remote-blocking-overlay');
      if (!el) {
        el = document.createElement('div');
        el.id = 'gy-remote-blocking-overlay';
        el.className = 'gy-native-overlay';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-modal', 'true');
        el.style.cssText = 'position:fixed;inset:0;z-index:14000;background:#f6f1e8;color:#26160c;' +
          'display:flex;align-items:center;justify-content:center;padding:calc(max(env(safe-area-inset-top,0px),16px)) 22px calc(max(env(safe-area-inset-bottom,0px),20px));' +
          'font-family:Montserrat Arabic,Montserrat,sans-serif;text-align:center;';
        el.innerHTML =
          '<div style="max-width:420px;width:100%;background:#ffffff;border-radius:26px;padding:28px 22px;box-shadow:0 16px 42px rgba(38,22,12,0.12);border:1px solid rgba(78,52,46,0.12)">' +
            '<div id="gy-rbo-icon" style="width:62px;height:62px;margin:0 auto 14px;border-radius:50%;background:rgba(171,89,61,0.12);display:flex;align-items:center;justify-content:center;font-size:28px">🪷</div>' +
            '<h2 id="gy-rbo-title" style="margin:0 0 10px;font-size:22px;font-weight:800;line-height:1.2;color:#26160c"></h2>' +
            '<p id="gy-rbo-desc" style="margin:0 0 18px;font-size:14px;line-height:1.5;color:rgba(60,42,33,0.82)"></p>' +
            '<div id="gy-rbo-meta" style="font-size:12px;font-weight:700;opacity:0.6;margin-bottom:18px"></div>' +
            '<button id="gy-rbo-primary" type="button" style="width:100%;min-height:48px;border:none;border-radius:16px;background:#4e342e;color:#fff;font-size:14px;font-weight:800;padding:12px 16px;cursor:pointer"></button>' +
          '</div>';
        if (document.body) document.body.appendChild(el);
        else document.addEventListener('DOMContentLoaded', function () {
          if (document.body && !document.getElementById('gy-remote-blocking-overlay')) document.body.appendChild(el);
        });
      }

      var iconEl = el.querySelector('#gy-rbo-icon');
      var titleEl = el.querySelector('#gy-rbo-title');
      var descEl = el.querySelector('#gy-rbo-desc');
      var metaEl = el.querySelector('#gy-rbo-meta');
      var btnEl = el.querySelector('#gy-rbo-primary');

      if (isMaint) {
        if (iconEl) iconEl.textContent = '🪷';
        if (titleEl) titleEl.textContent = en ? 'Brief studio maintenance' : 'Pausa breve por mantenimiento';
        if (descEl) descEl.textContent = evalRes.maintenanceMessage || '';
        if (metaEl) metaEl.textContent = 'GEN Yoga Studio';
        if (btnEl) {
          btnEl.id = 'gy-maint-retry-btn';
          btnEl.textContent = en ? 'Try again' : 'Reintentar ahora';
          btnEl.style.background = '#4e342e';
          btnEl.disabled = false;
          btnEl.onclick = async function () {
            btnEl.disabled = true;
            btnEl.textContent = en ? 'Checking...' : 'Comprobando...';
            await checkNow({ force: true, bypassCache: true });
            btnEl.disabled = false;
            btnEl.textContent = en ? 'Try again' : 'Reintentar ahora';
          };
        }
      } else {
        var storeName = evalRes.platform === 'ios' ? 'App Store' : 'Google Play';
        if (iconEl) iconEl.textContent = '✨';
        if (titleEl) titleEl.textContent = en ? 'New update required' : 'Actualización necesaria';
        if (descEl) {
          descEl.textContent = en
            ? ('A major improvement (v' + evalRes.minSupportedVersion + '+) is available so you can keep booking classes safely.')
            : ('Hay una mejora importante (v' + evalRes.minSupportedVersion + '+) necesaria para seguir reservando clases con normalidad.');
        }
        if (metaEl) {
          metaEl.textContent = (en ? 'Installed: v' : 'Instalada: v') + evalRes.installedVersion + ' · ' + (en ? 'Required: v' : 'Requerida: v') + evalRes.minSupportedVersion;
        }
        if (btnEl) {
          btnEl.id = 'gy-hard-update-btn';
          btnEl.textContent = en ? ('Update on ' + storeName) : ('Actualizar en ' + storeName);
          btnEl.style.background = '#ab593d';
          btnEl.disabled = false;
          btnEl.onclick = function () {
            openExternal(evalRes.storeUrl || defaultStoreUrl(evalRes.platform));
          };
        }
      }
      el.style.display = 'flex';
    }

    function showSoftBanner(evalRes) {
      hideBlockingOverlay();
      if (evalRes.dismissed) {
        hideSoftBanner();
        return;
      }
      try { sessionStorage.setItem(SESSION_SHOWN_KEY, '1'); } catch (e) {}

      var en = activeBridgeLang() === 'en';
      var storeName = evalRes.platform === 'ios' ? 'App Store' : 'Google Play';
      var banner = document.getElementById('gy-soft-update-banner');
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'gy-soft-update-banner';
        banner.className = 'gy-native-overlay';
        banner.setAttribute('role', 'status');
        banner.style.cssText = 'position:fixed;left:max(12px,env(safe-area-inset-left,0px));right:max(12px,env(safe-area-inset-right,0px));' +
          'bottom:calc(max(env(safe-area-inset-bottom,0px),var(--safe-area-inset-bottom,0px),12px) + 74px);' +
          'z-index:11500;max-width:540px;margin:0 auto;background:#26160c;color:#faf7f2;border-radius:18px;padding:12px 14px;' +
          'box-shadow:0 10px 28px rgba(0,0,0,0.28);border:1px solid rgba(255,255,255,0.14);' +
          'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-family:Montserrat Arabic,Montserrat,sans-serif;';
        banner.innerHTML =
          '<div style="min-width:0;flex:1 1 160px">' +
            '<div id="gy-su-title" style="font-size:13px;font-weight:800;line-height:1.25"></div>' +
            '<div id="gy-su-sub" style="font-size:11.5px;opacity:0.78;margin-top:2px;line-height:1.3"></div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0;margin-left:auto">' +
            '<button id="gy-su-action" type="button" style="min-height:38px;padding:7px 13px;border:none;border-radius:12px;background:#ab593d;color:#fff;font-size:12px;font-weight:800;cursor:pointer"></button>' +
            '<button id="gy-su-close" type="button" aria-label="' + (en ? 'Dismiss' : 'Descartar') + '" style="min-width:38px;min-height:38px;border:none;border-radius:12px;background:rgba(255,255,255,0.12);color:#fff;font-size:14px;font-weight:700;cursor:pointer">✕</button>' +
          '</div>';
        if (document.body) document.body.appendChild(banner);
        else document.addEventListener('DOMContentLoaded', function () {
          if (document.body && !document.getElementById('gy-soft-update-banner')) document.body.appendChild(banner);
        });
      }

      var tEl = banner.querySelector('#gy-su-title');
      var sEl = banner.querySelector('#gy-su-sub');
      var aEl = banner.querySelector('#gy-su-action');
      var cEl = banner.querySelector('#gy-su-close');

      if (tEl) {
        tEl.textContent = en
          ? ('Version v' + evalRes.latestVersion + ' is available')
          : ('Nueva versión v' + evalRes.latestVersion + ' disponible');
      }
      if (sEl) {
        sEl.textContent = en
          ? ('Update on ' + storeName + ' whenever convenient.')
          : ('Mejoras listas en ' + storeName + '. Puedes actualizar cuando quieras.');
      }
      if (aEl) {
        aEl.textContent = en ? 'Update' : 'Actualizar';
        aEl.onclick = function () {
          markSoftUpdateDismissed(evalRes.latestVersion);
          hideSoftBanner();
          openExternal(evalRes.storeUrl || defaultStoreUrl(evalRes.platform));
        };
      }
      if (cEl) {
        cEl.onclick = function () {
          markSoftUpdateDismissed(evalRes.latestVersion);
          hideSoftBanner();
        };
      }
      banner.style.display = 'flex';
    }

    function applyEvaluation(evalRes) {
      currentEvaluation = evalRes || { state: 'normal' };
      if (currentEvaluation.state === 'maintenance' || currentEvaluation.state === 'hard_update') {
        showBlockingOverlay(currentEvaluation);
      } else if (currentEvaluation.state === 'soft_update') {
        showSoftBanner(currentEvaluation);
      } else {
        hideBlockingOverlay();
        hideSoftBanner();
      }
      try {
        window.dispatchEvent(new CustomEvent('genyoga:remote-config-updated', { detail: currentEvaluation }));
      } catch (e) {}
      return currentEvaluation;
    }

    async function fetchRemoteConfig(platformKey) {
      if (!rawFetch) return null;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var tid = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, FETCH_TIMEOUT_MS) : null;
      try {
        // En web usamos public.configuracion (tabla existente en producción) para consultar mantenimiento
        // sin generar 404 en consola antes de desplegar la RPC móvil; en Android/iOS consultamos get_app_remote_config.
        if (!native || platformKey === 'web') {
          var webUrl = 'https://jkjifmrrlyncuwpjhxvk.supabase.co/rest/v1/configuracion?select=clave,valor&clave=in.(app_maintenance_mode,app_maintenance_message_es,app_maintenance_message_en)';
          var wRes = await rawFetch(webUrl, {
            method: 'GET',
            headers: { 'apikey': REMOTE_ANON_KEY },
            cache: 'no-store',
            signal: ctrl ? ctrl.signal : undefined
          });
          if (tid) clearTimeout(tid);
          if (!wRes || !wRes.ok) return null;
          var rows = await wRes.json();
          if (!Array.isArray(rows) || rows.length === 0) return null;
          var map = {};
          rows.forEach(function (r) { if (r && r.clave) map[r.clave] = r.valor; });
          return {
            platform: 'web',
            maintenance_mode: String(map.app_maintenance_mode || '').toLowerCase() === 'true',
            maintenance_message: {
              es: map.app_maintenance_message_es || '',
              en: map.app_maintenance_message_en || ''
            },
            min_supported_version: '18.0',
            latest_version: '18.5',
            store_url: 'https://genyoga.studio'
          };
        }
        var res = await rawFetch(REMOTE_RPC_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': REMOTE_ANON_KEY
          },
          body: JSON.stringify({ p_platform: platformKey }),
          cache: 'no-store',
          signal: ctrl ? ctrl.signal : undefined
        });
        if (tid) clearTimeout(tid);
        if (!res || !res.ok) return null;
        var data = await res.json();
        return (data && typeof data === 'object') ? data : null;
      } catch (e) {
        if (tid) clearTimeout(tid);
        return null;
      }
    }

    async function checkNow(opts) {
      var o = opts || {};
      var platformKey = o.platform || getPlatformKey();
      var installed = o.installedVersion || getInstalledVersion();
      var now = Date.now();

      if (!o.force && lastCheckAt && (now - lastCheckAt) < REFRESH_MIN_INTERVAL_MS) {
        return currentEvaluation;
      }
      lastCheckAt = now;

      if (!o.bypassCache) {
        var cached = readCache(platformKey);
        if (cached && cached.maintenance_mode !== true) {
          var cachedEval = evaluatePolicy(cached, installed, o);
          applyEvaluation(cachedEval);
        }
      }

      var fresh = await fetchRemoteConfig(platformKey);
      if (fresh) {
        writeCache(platformKey, fresh);
        return applyEvaluation(evaluatePolicy(fresh, installed, o));
      }

      // Si el endpoint falla o está offline, nunca bloquear la app si no hay mantenimiento vigente en caché reciente
      var fallbackCached = readCache(platformKey);
      if (fallbackCached) {
        return applyEvaluation(evaluatePolicy(fallbackCached, installed, o));
      }
      return applyEvaluation({ state: 'normal', platform: platformKey, installedVersion: installed });
    }

    // Ejecución ligera no bloqueante después del primer frame para no retrasar el arranque
    var triggerBootCheck = function () {
      setTimeout(function () { void checkNow({ force: true }); }, 150);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', triggerBootCheck);
    } else {
      triggerBootCheck();
    }

    window.addEventListener('genyoga:app-active', function () {
      void checkNow({ force: false });
    });
    window.addEventListener('genyoga:network-restored', function () {
      void checkNow({ force: true, bypassCache: true });
    });

    return {
      compareVersions: compareVersions,
      evaluatePolicy: evaluatePolicy,
      applyEvaluation: applyEvaluation,
      checkNow: checkNow,
      getCurrentState: function () { return currentEvaluation; }
    };
  }

  try {
    var native = isNative();
    syncAndroidStatusBar();
    window.gyTelemetry = initObservabilityBridge(native);
    installGlobalErrorBoundary();
    hookExternalLinks();
    watchConnectivity(native);
    hookAppLifecycle(native);
    installResilientFetch(native);
    installTouchPolish();
    installKeyboardHandler(native);
    window.gyNotifications = initNotificationBridge(native);
    window.gyRemoteConfig = initRemoteConfigBridge(native);
    if (native) {
      hookBackButton(native);
      hookAppUrlOpen(native);
      hookStripeRedirects(native);
    }
    hideSplash(native);
  } catch (e) { console.warn('[capacitor-bridge] bootstrap error:', e); }
})();
