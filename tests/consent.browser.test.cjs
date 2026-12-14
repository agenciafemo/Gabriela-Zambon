/* Executa o HTML real no Chrome headless, sem pacotes ou acesso a terceiros.
 * Os scripts dos fornecedores são substituídos por stubs de transporte.
 * Verifica os pedidos de carregamento e as chamadas do site, não a aprovação
 * dos eventos nem a atribuição de conversões nas plataformas.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { readFile, mkdtemp, rm, access } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { tmpdir } = require('node:os');

const root = resolve(__dirname, '..');
let server, chrome, profile, browser, origin;
let commandId = 0;
const pending = new Map();
const sessions = new Map();
const storageKey = 'site-consent-v1';
const preference = (analytics, marketing, updatedAt = Date.now()) =>
  JSON.stringify({ version: 1, analytics, marketing, updatedAt });

function send(method, params = {}, sessionId) {
  const id = ++commandId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 15000);
    pending.set(id, { resolve, reject, timer });
    browser.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = path === '/' ? 'index.html' : path.slice(1);
    if (!['index.html', 'consent.js', 'contador.js', 'LOGO.png', 'OLHO.png', 'OLHOPISCA.png', 'ZAMBON.JPG'].includes(file)) {
      res.writeHead(404); res.end(); return;
    }
    try {
      const content = await readFile(join(root, file));
      const type = file.endsWith('.html') ? 'text/html; charset=utf-8' :
        file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'image/' + (file.endsWith('.png') ? 'png' : 'jpeg');
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(content);
    } catch (_) { res.writeHead(500); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
  const candidates = [process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].filter(Boolean);
  let executable;
  for (const path of candidates) { try { await access(path); executable = path; break; } catch (_) {} }
  assert.ok(executable, 'Defina CHROME_PATH para um Chrome/Edge instalado');
  profile = await mkdtemp(join(tmpdir(), 'olhoseco-consent-'));
  chrome = spawn(executable, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-extensions',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true });
  const endpoint = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Chrome não iniciou: ' + output)), 15000);
    chrome.once('error', error => { clearTimeout(timer); reject(error); });
    chrome.once('exit', code => { clearTimeout(timer); reject(new Error('Chrome encerrou: ' + code + ' ' + output)); });
    chrome.stderr.on('data', chunk => {
      output += chunk;
      const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
  });
  browser = new WebSocket(endpoint);
  await new Promise((resolve, reject) => { browser.onopen = resolve; browser.onerror = reject; });
  browser.onmessage = async event => {
    const data = JSON.parse(event.data);
    if (data.id) {
      const entry = pending.get(data.id);
      if (!entry) return;
      clearTimeout(entry.timer); pending.delete(data.id);
      if (data.error) entry.reject(new Error(JSON.stringify(data.error))); else entry.resolve(data.result);
      return;
    }
    const session = sessions.get(data.sessionId);
    if (!session) return;
    if (data.method === 'Runtime.exceptionThrown') session.errors.push(data.params.exceptionDetails.text);
    if (data.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = data.params;
    try {
      if (request.url.startsWith(origin + '/')) {
        await send('Fetch.continueRequest', { requestId }, data.sessionId);
      } else {
        session.requests.push(request.url);
        if (request.url.endsWith('/lp-contador')) session.contagens.push(request);
        let script = '';
        if (request.url.includes('/fbevents.js')) {
          script = 'window.__metaCalls=[];window.fbq.callMethod=function(){window.__metaCalls.push(Array.from(arguments));};window.fbq.queue.splice(0).forEach(function(a){window.fbq.callMethod.apply(null,a);});';
        }
        await send('Fetch.fulfillRequest', { requestId, responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
          body: Buffer.from(script).toString('base64') }, data.sessionId);
      }
    } catch (error) { session.errors.push(error.message); }
  };
});

after(async () => {
  if (browser && browser.readyState === WebSocket.OPEN) {
    await send('Browser.close').catch(() => {}); browser.close();
  }
  if (chrome && chrome.exitCode === null) {
    await new Promise(resolve => { const timer = setTimeout(() => { chrome.kill(); resolve(); }, 3000);
      chrome.once('exit', () => { clearTimeout(timer); resolve(); }); });
  }
  if (server) await new Promise(resolve => server.close(resolve));
  // profile é criado exclusivamente por este teste, sob o diretório temporário.
  if (profile && profile.startsWith(join(tmpdir(), 'olhoseco-consent-'))) {
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

async function page(t, seed = {}, setup = '', path = '/') {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const state = { requests: [], contagens: [], errors: [], sessionId };
  sessions.set(sessionId, state);
  t.after(async () => { await send('Target.disposeBrowserContext', { browserContextId }); sessions.delete(sessionId); });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    if (location.origin === ${JSON.stringify(origin)}) {
      if (!sessionStorage.getItem('test-seeded')) {
        for (const [key,value] of Object.entries(${JSON.stringify(seed)})) localStorage.setItem(key,value);
        sessionStorage.setItem('test-seeded','1');
      }
      ${setup}
    }` }, sessionId);
  state.eval = async expression => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  state.wait = async expression => {
    for (let i = 0; i < 100; i++) {
      try { if (await state.eval(expression)) return; } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Condição não satisfeita: ' + expression);
  };
  state.click = id => state.eval(`(() => {
    const button=document.getElementById(${JSON.stringify(id)});
    if (!button || button.hidden || getComputedStyle(button).display==='none') throw new Error('Botão não visível: '+${JSON.stringify(id)});
    button.click();
  })()`);
  state.ready = () => state.wait("document.readyState === 'complete' && typeof gtag === 'function'");
  state.calls = () => state.eval('({google:dataLayer.map(a=>Array.from(a)),meta:window.__metaCalls || (window.fbq ? window.fbq.queue.map(a=>Array.from(a)) : [])})');
  state.tags = () => state.requests.filter(url => /googletagmanager|facebook/.test(url));
  state.contact = async () => {
    await state.eval(`(() => { const link=document.querySelector('a[href*="wa.me"]');
      link.addEventListener('click', e=>e.preventDefault(), {once:true}); link.click(); })()`);
  };
  await send('Page.navigate', { url: origin + path }, sessionId);
  await state.ready();
  return state;
}

test('sem escolha: nenhuma tag, evento de contato ou fallback noscript', async t => {
  const p = await page(t);
  assert.deepEqual(p.tags(), []);
  await p.contact();
  assert.deepEqual((await p.calls()).google.filter(c => c[0] === 'event'), []);
  assert.equal(await p.eval("document.getElementById('cookie-banner').classList.contains('oculto')"), false);
  assert.equal(await p.eval("Array.from(document.querySelectorAll('noscript')).some(n => /facebook|googletagmanager/.test(n.textContent))"), false);
  assert.deepEqual(p.errors, []);
});

test('recusa persiste, limpa cookies e mantém atendimento e política disponíveis', async t => {
  const p = await page(t, {}, "document.cookie='_ga=old;path=/';document.cookie='_fbp=old;path=/';");
  assert.equal(await p.eval('document.cookie'), '');
  await p.click('cookie-rec');
  assert.deepEqual(p.tags(), []);
  assert.equal(JSON.parse(await p.eval(`localStorage.getItem('${storageKey}')`)).marketing, false);
  await send('Page.reload', {}, p.sessionId); await p.ready();
  assert.equal(await p.eval("document.getElementById('cookie-banner').classList.contains('oculto')"), true);
  await p.eval("document.querySelector('footer [data-open-privacy]').click()");
  assert.equal(await p.eval("document.getElementById('modal-privacidade').classList.contains('oculto')"), false);
  await p.click('modal-fechar');
  await p.click('cookie-preferencias');
  assert.equal(await p.eval("document.querySelectorAll('#cookie-banner input').length"), 0);
  assert.equal(await p.eval("document.getElementById('cookie-ok').hidden"), false);
  assert.deepEqual(p.tags(), []);
  assert.deepEqual(p.errors, []);
});

test('aceite: uma tag por fornecedor, configuração manual da Meta e eventos mínimos', async t => {
  const p = await page(t);
  await p.contact();
  await p.click('cookie-ok');
  await p.wait("!!window.__metaCalls");
  await p.contact();
  const calls = await p.calls();
  assert.equal(p.tags().length, 2);
  assert.deepEqual(calls.meta.find(c=>c[0]==='init'), ['init','2205436053337067']);
  assert.ok(p.tags().every(url => !url.includes('/gtm.js')));
  assert.deepEqual(calls.meta.filter(c => c[0] === 'track'), [['track', 'PageView'], ['track', 'Contact']]);
  assert.ok(calls.meta.findIndex(c => c[1] === 'autoConfig' && c[2] === false) < calls.meta.findIndex(c => c[0] === 'init'));
  assert.deepEqual(calls.google.filter(c => c[0] === 'event'), [
    ['event', 'whatsapp_click', { send_to: 'G-GRPZG149YM' }],
    ['event', 'conversion', { send_to: 'AW-717719624/GsjVCMvGpd0cEMiQntYC' }]
  ]);
  assert.equal(JSON.stringify(calls).includes('olho-seco'), false);
  await p.click('cookie-preferencias'); await p.click('cookie-ok');
  assert.equal(p.tags().length, 2, 'salvar a mesma preferência não duplica as tags');
  assert.deepEqual(p.errors, []);
});

test('retirada de autorização recarrega, remove tags e interrompe cliques', async t => {
  const p = await page(t, { [storageKey]: preference(true, true) });
  await p.wait('!!window.__metaCalls');
  await p.eval("document.cookie='_ga=test;path=/';document.cookie='_gcl_au=test;path=/';document.cookie='_fbp=test;path=/'");
  await p.click('cookie-preferencias');
  const count = p.tags().length;
  await p.click('cookie-rec');
  await p.wait("!window.fbq && typeof gtag === 'function' && JSON.parse(localStorage.getItem('site-consent-v1')).marketing === false");
  await p.ready(); await p.contact();
  assert.equal(p.tags().length, count);
  assert.equal(await p.eval('document.cookie'), '');
  assert.deepEqual((await p.calls()).google.filter(c => c[0] === 'event'), []);
  assert.deepEqual(p.errors, []);
});

test('aceitar depois de recusar não reenvia cliques anteriores', async t => {
  const p = await page(t, { [storageKey]: preference(false, false) });
  await p.contact();
  await p.click('cookie-preferencias');
  await p.click('cookie-ok');
  await p.wait('!!window.__metaCalls');
  assert.equal((await p.calls()).google.some(c => c[0] === 'event'), false);
  await p.contact();
  assert.equal((await p.calls()).meta.filter(c => c[1] === 'Contact').length, 1);
  assert.deepEqual(p.errors, []);
});

test('preferência alterada em outra aba recarrega com as tags bloqueadas', async t => {
  const p = await page(t, { [storageKey]: preference(true, true) });
  await p.wait('!!window.__metaCalls');
  const count = p.tags().length;
  await p.eval(`localStorage.setItem('${storageKey}',${JSON.stringify(preference(false, false))});
    window.dispatchEvent(new StorageEvent('storage',{key:'${storageKey}'}))`);
  await p.wait("!window.fbq && typeof gtag === 'function'");
  await p.ready(); await p.contact();
  assert.equal(p.tags().length, count);
  assert.equal((await p.calls()).google.some(c => c[0] === 'event'), false);
  assert.deepEqual(p.errors, []);
});

for (const [label, seed] of [
  ['aceite antigo', { 'cookies-ok': '1' }],
  ['preferência vencida', { [storageKey]: preference(true, true, Date.now() - 181 * 86400000) }],
  ['preferência inválida', { [storageKey]: '{broken' }],
  ['data futura', { [storageKey]: preference(true, true, Date.now() + 86400000) }]
]) {
  test(label + ': solicita nova autorização e mantém tags bloqueadas', async t => {
    const p = await page(t, seed);
    assert.deepEqual(p.tags(), []);
    assert.equal(await p.eval("document.getElementById('cookie-banner').classList.contains('oculto')"), false);
    assert.deepEqual(p.errors, []);
  });
}

test('armazenamento bloqueado: recusar, aceitar e retirar continuam funcionando', async t => {
  const p = await page(t, {}, "Object.defineProperty(window,'localStorage',{get(){throw new DOMException('blocked','SecurityError')}});");
  await p.click('cookie-rec');
  assert.deepEqual(p.tags(), []);
  await p.click('cookie-preferencias');
  await p.click('cookie-ok');
  await p.wait('!!window.__metaCalls');
  await p.click('cookie-preferencias'); await p.click('cookie-rec');
  await p.wait("!window.fbq && typeof gtag === 'function'");
  assert.equal(await p.eval("document.getElementById('cookie-banner').classList.contains('oculto')"), false);
  assert.deepEqual(p.errors, []);
});

test('mobile: botões visíveis e modal de política acessível após consentimento', async t => {
  const p = await page(t);
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, p.sessionId);
  assert.deepEqual(await p.eval("Array.from(document.querySelectorAll('#cookie-banner .cookie-acoes button')).map(b=>b.textContent)"), ['Recusar','Aceitar']);
  assert.equal(await p.eval("document.querySelectorAll('#cookie-banner input').length"),0);
  assert.equal(await p.eval(`(() => { const b=document.getElementById('cookie-banner').getBoundingClientRect();
    return b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight; })()`), true);
  assert.equal(await p.eval('document.documentElement.scrollWidth <= innerWidth'), true);
  const screenshot = process.env.CONSENT_SCREENSHOT;
  if (screenshot) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, p.sessionId);
    await require('node:fs/promises').writeFile(screenshot, Buffer.from(data, 'base64'));
  }
  await p.click('cookie-ok');
  await p.eval("document.querySelector('footer [data-open-privacy]').click()");
  assert.equal(await p.eval("document.activeElement.id"), 'modal-fechar');
  await p.eval("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  assert.equal(await p.eval("document.getElementById('modal-privacidade').classList.contains('oculto')"), true);
  assert.deepEqual(p.errors, []);
});

test('vídeo: estatísticas e cookie do player desligados, e cookie antigo removido', async t => {
  const p = await page(t, {}, "document.cookie='muxData=mux_viewer_id=antigo;path=/';");
  assert.equal(await p.eval(`Array.from(document.querySelectorAll('mux-player')).length`), 1);
  assert.equal(await p.eval(`Array.from(document.querySelectorAll('mux-player')).every(v => v.hasAttribute('disable-tracking') && v.hasAttribute('disable-cookies'))`), true);
  assert.equal(await p.eval('document.cookie'), '');
  assert.deepEqual(p.errors, []);
});

// --- Contador anônimo (contador.js) ---
const contador = async (p, minimo) => {
  for (let i = 0; i < 60 && p.contagens.length < minimo; i++) await new Promise(r => setTimeout(r, 30));
  await new Promise(r => setTimeout(r, 120)); // dá tempo de aparecer um envio a mais
  return p.contagens.map(c => JSON.parse(c.postData));
};
const semRastro = async p => {
  assert.equal(await p.eval('document.cookie'), '');
  assert.equal(await p.eval('sessionStorage.length'), 1, 'só a marca do próprio teste');
};

test('contador: sem escolha, conta 1 visita e 1 clique mesmo com toques repetidos', async t => {
  const p = await page(t);
  assert.deepEqual(await contador(p, 1), [{ t: 'visita', a: '', o: '' }]);
  await p.contact(); await p.contact(); await p.contact();
  assert.deepEqual((await contador(p, 2)).map(c => c.t), ['visita', 'clique']);
  assert.deepEqual(p.tags(), [], 'nada vai para Google ou Meta');
  assert.equal(await p.eval('localStorage.length'), 0);
  await semRastro(p);
  assert.deepEqual(p.errors, []);
});

test('contador: envia só tipo, anúncio e origem, sem cookies nem endereço completo', async t => {
  const p = await page(t, {}, "document.cookie='teste=1;path=/';", '/?utm_source=fb&utm_content=120261336553340537&fbclid=segredo&nome=Maria');
  await p.contact();
  assert.deepEqual(await contador(p, 2), [
    { t: 'visita', a: '120261336553340537', o: 'fb' }, { t: 'clique', a: '120261336553340537', o: 'fb' }]);
  for (const c of p.contagens) {
    const cabecalhos = Object.fromEntries(Object.entries(c.headers).map(([k, v]) => [k.toLowerCase(), v]));
    assert.equal(c.method, 'POST');
    assert.equal(cabecalhos.cookie, undefined);
    assert.equal(/segredo|Maria|fbclid/.test(JSON.stringify(c)), false);
  }
  assert.deepEqual(p.errors, []);
});

test('contador: parâmetros alterados no link não são enviados como texto livre', async t => {
  const p = await page(t, {}, '', '/?utm_source=maria%40email.com&utm_content=Maria%20Silva');
  assert.deepEqual(await contador(p, 1), [{ t: 'visita', a: '', o: 'outro' }]);
  const quebrado = await page(t, {}, '', '/?utm_source=%E0%A4%A&gclid=abc');
  assert.deepEqual(await contador(quebrado, 1), [{ t: 'visita', a: '', o: 'google' }]);
  assert.deepEqual(quebrado.errors, []);
});

test('contador: funciona depois de recusar e de aceitar, sem duplicar', async t => {
  const recusou = await page(t);
  await recusou.click('cookie-rec'); await recusou.contact();
  assert.deepEqual((await contador(recusou, 2)).map(c => c.t), ['visita', 'clique']);
  assert.deepEqual(recusou.tags(), []);
  const aceitou = await page(t);
  await aceitou.click('cookie-ok'); await aceitou.wait('!!window.__metaCalls'); await aceitou.contact();
  assert.deepEqual((await contador(aceitou, 2)).map(c => c.t), ['visita', 'clique']);
  assert.equal((await aceitou.calls()).meta.filter(c => c[1] === 'Contact').length, 1);
});

test('contador: atualizar a página não vira visita nova', async t => {
  const p = await page(t);
  await contador(p, 1);
  await send('Page.reload', {}, p.sessionId); await p.ready();
  assert.deepEqual((await contador(p, 2)).map(c => c.t), ['visita']);
});

test('contador: com erro ou fora do ar, o link do WhatsApp continua funcionando', async t => {
  for (const setup of ["window.fetch=function(){throw new Error('fora do ar')};", "window.fetch=function(){return Promise.reject(new Error('fora do ar'))};", 'window.fetch=undefined;']) {
    const p = await page(t, {}, setup);
    assert.equal(await p.eval(`(() => { const link=document.querySelector('a[href*="wa.me"]'); let liberado=false;
      window.addEventListener('click', e=>{ liberado=!e.defaultPrevented; e.preventDefault(); }, {once:true}); link.click(); return liberado; })()`), true);
    assert.deepEqual(p.errors, []);
  }
});
