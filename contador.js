/* Contador anônimo da FEMO: soma visitas e cliques no WhatsApp.
 * Funciona com qualquer escolha de cookies porque não identifica ninguém:
 * não grava nem lê cookies ou armazenamento do navegador, e envia somente o
 * tipo da contagem, o código do anúncio e a origem que já estão no link.
 * Não envia nada ao Google ou à Meta. Para isso, ver consent.js.
 */
(function () {
  'use strict';

  var ENDPOINT = 'https://cdalntmqromwpnurdnle.supabase.co/functions/v1/lp-contador';
  var contatoContado = false;

  function parametro(nome) {
    var par = new RegExp('[?&]' + nome + '=([^&#]*)').exec(window.location.search);
    try { return par ? decodeURIComponent(par[1]) : ''; } catch (_) { return ''; }
  }

  function enviar(tipo) {
    // Uma falha aqui nunca pode atrapalhar a página ou a abertura do WhatsApp.
    try {
      var anuncio = parametro('utm_content');
      var origem = parametro('utm_source') || (parametro('gclid') ? 'google' : '');
      window.fetch(ENDPOINT, {
        method: 'POST',
        mode: 'no-cors',
        credentials: 'omit', // não envia nem aceita cookies
        referrerPolicy: 'strict-origin', // só o endereço do site, sem a página
        keepalive: true, // termina mesmo se a pessoa sair da página
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          t: tipo,
          a: /^[0-9]{10,25}$/.test(anuncio) ? anuncio : '',
          o: /^[a-z]{2,20}$/i.test(origem) ? origem : (origem ? 'outro' : '')
        })
      }).catch(function () {});
    } catch (_) {}
  }

  // Atualizar a página ou voltar para ela não é uma visita nova.
  function visitaNova() {
    try {
      var entrada = window.performance.getEntriesByType('navigation')[0];
      return !entrada || entrada.type === 'navigate';
    } catch (_) { return true; }
  }

  document.addEventListener('click', function (event) {
    if (contatoContado) return;
    var alvo = event.target;
    var link = alvo && typeof alvo.closest === 'function' && alvo.closest('a[href]');
    if (!link || !/^(whatsapp:|https:\/\/(wa\.me|api\.whatsapp\.com)\/)/i.test(link.href)) return;
    contatoContado = true; // no máximo um por abertura da página
    enviar('clique');
  }, true);

  if (!visitaNova()) return;
  if (document.prerendering) {
    document.addEventListener('prerenderingchange', function () { enviar('visita'); }, { once: true });
  } else {
    enviar('visita');
  }
})();
