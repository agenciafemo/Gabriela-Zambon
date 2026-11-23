/* Tags diretas: não carregar o contêiner GTM sem auditar suas tags e consentimentos.
 * Os eventos continuam sujeitos às restrições de saúde de cada plataforma.
 * A ausência de parâmetros personalizados não torna um evento permitido por si só.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'site-consent-v1';
  var MAX_AGE = 180 * 24 * 60 * 60 * 1000;
  var ANALYTICS_ID = 'G-GRPZG149YM';
  var ADS_ID = 'AW-717719624';
  var ADS_CONVERSION = ADS_ID + '/GsjVCMvGpd0cEMiQntYC';
  var PIXEL_ID = '2205436053337067';
  var googleLoaded = false;
  var analyticsStarted = false;
  var marketingStarted = false;
  var returnFocus = null;
  var privacyFocus = null;
  var reloading = false;

  function readConsent() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
      var age = saved && Date.now() - saved.updatedAt;
      if (saved && saved.version === 1 && typeof saved.analytics === 'boolean' &&
          typeof saved.marketing === 'boolean' && typeof saved.updatedAt === 'number' &&
          age >= 0 && age < MAX_AGE) return saved;
    } catch (_) { /* Armazenamento indisponível: nenhum consentimento presumido. */ }
    return null;
  }

  var consent = readConsent();
  var current = consent || { analytics: false, marketing: false };
  var banner = document.getElementById('cookie-banner');
  var modal = document.getElementById('modal-privacidade');
  var closeModal = document.getElementById('modal-fechar');

  // O banner antigo não registrava as finalidades nem bloqueava as tags.
  // Seu aceite não é migrado como autorização para esta implementação.
  try { window.localStorage.removeItem('cookies-ok'); } catch (_) {}

  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag('consent', 'default', {
    analytics_storage: 'denied', ad_storage: 'denied',
    ad_user_data: 'denied', ad_personalization: 'denied'
  });
  window.gtag('set', 'ads_data_redaction', true);
  window.gtag('set', 'allow_ad_personalization_signals', false);
  window.gtag('set', 'url_passthrough', false);

  function addScript(src) {
    var script = document.createElement('script');
    script.async = true;
    script.src = src;
    document.head.appendChild(script);
  }

  function clearOptionalCookies(analytics, marketing) {
    var hostnameParts = window.location.hostname.split('.');
    var domains = [''];
    for (var i = 0; i < hostnameParts.length - 1; i++) {
      var domain = hostnameParts.slice(i).join('.');
      domains.push('; domain=' + domain, '; domain=.' + domain);
    }
    document.cookie.split(';').forEach(function (cookie) {
      var name = cookie.trim().split('=')[0];
      var analyticsCookie = /^(_ga(?:_|$)|_gid$|_gat(?:_|$))/.test(name);
      var marketingCookie = /^(_gcl_|_fbp$|_fbc$)/.test(name);
      if (!(analytics && analyticsCookie) && !(marketing && marketingCookie)) return;
      domains.forEach(function (domain) {
        document.cookie = name + '=; Max-Age=0; path=/' + domain + '; SameSite=Lax';
      });
    });
  }

  function startGoogle() {
    if (googleLoaded) return;
    googleLoaded = true;
    window.gtag('js', new Date());
    addScript('https://www.googletagmanager.com/gtag/js?id=' +
      (current.analytics ? ANALYTICS_ID : ADS_ID));
  }

  function startMeta() {
    if (window.fbq) return;
    var fbq = window.fbq = function () {
      if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
      else fbq.queue.push(arguments);
    };
    window._fbq = fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    // Manual Only: não coletar automaticamente metadados e textos de botões.
    fbq('set', 'autoConfig', false, PIXEL_ID);
    fbq('consent', 'grant');
    fbq('init', PIXEL_ID);
    fbq('track', 'PageView');
    addScript('https://connect.facebook.net/en_US/fbevents.js');
  }

  function applyConsent(next) {
    current = next;
    window['ga-disable-' + ANALYTICS_ID] = !next.analytics;
    window.gtag('consent', 'update', {
      analytics_storage: next.analytics ? 'granted' : 'denied',
      ad_storage: next.marketing ? 'granted' : 'denied',
      ad_user_data: next.marketing ? 'granted' : 'denied',
      ad_personalization: 'denied'
    });
    clearOptionalCookies(!next.analytics, !next.marketing);

    if (next.analytics || next.marketing) startGoogle();
    if (next.analytics && !analyticsStarted) {
      analyticsStarted = true;
      window.gtag('config', ANALYTICS_ID, {
        allow_google_signals: false,
        allow_ad_personalization_signals: false
      });
    }
    if (next.marketing && !marketingStarted) {
      marketingStarted = true;
      window.gtag('config', ADS_ID, { allow_ad_personalization_signals: false });
      startMeta();
    }
  }

  function setConsent(analytics, marketing) {
    if (reloading) return;
    var next = { version: 1, analytics: analytics, marketing: marketing, updatedAt: Date.now() };
    var withdrawn = (current.analytics && !analytics) || (current.marketing && !marketing);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch (_) {}
    consent = next;
    if (withdrawn) {
      // Recarregar também remove bibliotecas/listeners já instalados, inclusive
      // quando a retirada ocorre antes de terminar o download de uma tag.
      reloading = true;
      current = next;
      window['ga-disable-' + ANALYTICS_ID] = !analytics;
      window.gtag('consent', 'update', {
        analytics_storage: analytics ? 'granted' : 'denied',
        ad_storage: marketing ? 'granted' : 'denied',
        ad_user_data: marketing ? 'granted' : 'denied',
        ad_personalization: 'denied'
      });
      if (!marketing && window.fbq) window.fbq('consent', 'revoke');
      clearOptionalCookies(!analytics, !marketing);
      window.location.reload();
      return;
    }
    applyConsent(next);
    banner.classList.add('oculto');
    if (returnFocus) returnFocus.focus();
  }

  document.getElementById('cookie-ok').addEventListener('click', function () {
    setConsent(true, true);
  });
  document.getElementById('cookie-rec').addEventListener('click', function () {
    setConsent(false, false);
  });
  document.getElementById('cookie-preferencias').addEventListener('click', function (event) {
    returnFocus = event.currentTarget;
    banner.classList.remove('oculto');
    document.getElementById('cookie-rec').focus();
  });

  // Privacidade continua acessível mesmo após recusar ou aceitar os cookies.
  function hidePrivacy() {
    modal.classList.add('oculto');
    if (privacyFocus) privacyFocus.focus();
  }
  document.querySelectorAll('[data-open-privacy]').forEach(function (button) {
    button.addEventListener('click', function () {
      privacyFocus = button;
      modal.classList.remove('oculto');
      closeModal.focus();
    });
  });
  closeModal.addEventListener('click', hidePrivacy);
  modal.addEventListener('click', function (event) {
    if (event.target === modal) hidePrivacy();
  });
  document.addEventListener('keydown', function (event) {
    if (modal.classList.contains('oculto')) return;
    if (event.key === 'Escape') hidePrivacy();
    if (event.key !== 'Tab') return;
    var focusable = modal.querySelectorAll('button, a[href]');
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  });

  document.addEventListener('click', function (event) {
    if (reloading || (!current.analytics && !current.marketing)) return;
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    var link = target.closest('a[href]');
    if (!link) return;
    var url;
    try { url = new URL(link.href, window.location.href); } catch (_) { return; }
    if (url.protocol !== 'whatsapp:' &&
        !(url.protocol === 'https:' && (url.hostname === 'wa.me' || url.hostname === 'api.whatsapp.com'))) return;
    // Não enfileirar cliques anteriores ao aceite nem enviar a mensagem,
    // a condição médica, a URL de destino ou a seção onde ocorreu o clique.
    if (current.analytics) {
      window.gtag('event', 'whatsapp_click', { send_to: ANALYTICS_ID });
    }
    if (current.marketing) {
      window.gtag('event', 'conversion', { send_to: ADS_CONVERSION });
      window.fbq('track', 'Contact');
    }
  }, true);

  // Mudanças feitas em outra aba também encerram as tags desta página.
  window.addEventListener('storage', function (event) {
    if (event.key === STORAGE_KEY || event.key === null) {
      current = { analytics: false, marketing: false };
      reloading = true;
      window.location.reload();
    }
  });

  applyConsent(current);
  if (consent) banner.classList.add('oculto');
})();
