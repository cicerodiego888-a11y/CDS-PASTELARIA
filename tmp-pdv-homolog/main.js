'use strict';
// Homologação CDSinho 3D na página REAL do PDV.
// - Backend real (porta 3210) + banco oficial (somente leitura nesta sessão).
// - JWT de usuário admin existente (emitido localmente, sem chamada de login).
// - Mesmas flags do electron-common.js corrigido + preload/CSP reais.
const { app, BrowserWindow, session } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
process.env.CDS_APP_MODULO = 'pdv';

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-features', 'UseSkiaRenderer');
app.commandLine.appendSwitch('disable-http-cache');

const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const BASE = 'http://127.0.0.1:3210';
const TOKEN = fs.readFileSync(path.join(ROOT, 'tmp-pdv-token.txt'), 'utf8').trim();
const USER_JSON = JSON.stringify({
  id: 1, usuario_id: 1, username: 'Diego', role: 'admin', perfil: 'SUPER_ADMIN',
  nome: 'Diego', permissoes: [], terminal_id: null, caixa_sessao_id: null,
  unidade_cozinha_id: null, troca_senha_obrigatoria: false
});

// Instrumentação injetada antes de qualquer script da página (mundo principal).
// Fonte única: init-script.js (também carregada pelo preload.js).
const INIT_SCRIPT = fs.readFileSync(path.join(__dirname, 'init-script.js'), 'utf8');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function evalJs(win, code) {
  try { return await win.webContents.executeJavaScript(code); }
  catch (e) { return { erro: String(e) }; }
}
async function diag(win) { return evalJs(win, 'window.__diag && window.__diag()'); }

async function ultimoFrame(win, nome, filtro) {
  const f = await evalJs(win, `(function(){
    var a = (window.__frames || []).filter(function(f){ return ${filtro || 'true'}; });
    return a.length ? a[a.length - 1] : null;
  })()`);
  if (f && f.url) {
    const b64 = f.url.replace(/^data:image\/png;base64,/, '');
    fs.writeFileSync(path.join(OUT, nome + '.png'), Buffer.from(b64, 'base64'));
    console.log('[FRAME]', nome, f.w + 'x' + f.h, 't=' + f.t);
  } else console.log('[FRAME]', nome, 'indisponível');
  return f;
}

async function esperar(win, condFn, timeoutMs, rotulo) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const d = await diag(win);
    if (condFn(d)) return d;
    await sleep(500);
  }
  console.log('[TIMEOUT]', rotulo, JSON.stringify(await diag(win)));
  return diag(win);
}

app.whenReady().then(async () => {
  try {
    const { aplicarCspElectron } = require(path.join(ROOT, 'electron-csp'));
    aplicarCspElectron();
  } catch (e) { console.log('[CSP] falha ao aplicar:', e.message); }

  // Bearer token em todas as requests do PDV (mesma técnica do homolog oficial)
  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    if (details.url.startsWith(BASE)) {
      headers.Authorization = `Bearer ${TOKEN}`;
    }
    callback({ requestHeaders: headers });
  });

  const win = new BrowserWindow({
    width: 1366, height: 768, show: true, alwaysOnTop: true,
    title: 'PDV Real — Homolog CDSinho',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });
  win.webContents.on('console-message', (e, level, msg) => {
    if (level >= 2) console.log('[PAGE:' + level + ']', String(msg).slice(0, 300));
  });

  // 1) origem: login page (sem auth) para semear localStorage
  await win.loadURL(`${BASE}/login?modulo=pdv&estacao_hostname=HOMOLOG`);
  await sleep(1200);

  // injeta instrumentação antes dos scripts do /pdv
  try {
    await win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: INIT_SCRIPT });
    console.log('[CDP] init script registrado');
  } catch (e) { console.log('[CDP] falha:', e.message); }

  await evalJs(win, `localStorage.setItem('token', ${JSON.stringify(TOKEN)});
    localStorage.setItem('user', ${JSON.stringify(USER_JSON)});
    localStorage.setItem('cds_app_modulo', 'pdv');
    'ok'`);
  console.log('[SESSAO] token+user gravados no localStorage');

  // 2) PDV real
  await win.loadURL(`${BASE}/pdv`);
  console.log('[ELECTRON] /pdv carregado');
  await sleep(4000);

  await sleep(3000);
  const probe = await evalJs(win, `({
    path: location.pathname + location.search,
    diag: typeof window.__diag,
    frames: (window.__frames || []).length,
    renderStats: window.__renderStats ? window.__renderStats.count : null,
    href: location.href
  })`);
  console.log('[PROBE]', JSON.stringify(probe));

  const d0 = await diag(win);
  console.log('[DIAG@load]', JSON.stringify(d0));
  if (d0 !== undefined) fs.writeFileSync(path.join(OUT, '00-pos-load.json'), JSON.stringify(d0, null, 1));

  // Se houver seletor de empresa visível, escolhe a matriz padrão via API (GET)
  const empInfo = await evalJs(win, `(async function(){
    try {
      var r = await fetch('/api/empresas/contexto/padrao', { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } });
      var j = await r.json().catch(function(){ return null; });
      return { status: r.status, body: j };
    } catch (e) { return { erro: String(e) }; }
  })()`);
  console.log('[EMPRESA padrao]', JSON.stringify(empInfo).slice(0, 400));

  const dPronto = await esperar(win,
    d => d && d.slotPronto && d.canvasExiste && d.renderStats && d.renderStats.count > 3,
    45000, 'pronto');
  console.log('[DIAG@pronto]', JSON.stringify(dPronto));

  if (!dPronto || !dPronto.canvasExiste || dPronto.fallbackDisplay !== 'none') {
    console.log('[FALHA] mascote não ficou pronto');
    await ultimoFrame(win, '00-falha');
    const logs = await evalJs(win, '(window.__homolog && window.__homolog.logs || []).slice(-30)');
    console.log('[PAGE-LOGS]', JSON.stringify(logs, null, 1));
    await sleep(1500);
    app.exit(2);
    return;
  }

  // FPS por 3s
  const s0 = (await diag(win)).renderStats;
  const r0 = await evalJs(win, 'window.__rafCount || 0');
  await sleep(3000);
  const s1 = (await diag(win)).renderStats;
  const r1 = await evalJs(win, 'window.__rafCount || 0');
  console.log('[FPS] renders/s =', s1 && s0 ? ((s1.count - s0.count) / 3).toFixed(1) : '?',
    '| RAF/s =', ((r1 - r0) / 3).toFixed(1),
    '| avgMs =', s1 && s1.avgMs, '| perSize =', JSON.stringify(s1 && s1.perSize));

  await ultimoFrame(win, '01-idle-fab', 'f.w<60');
  await sleep(800);

  // sono (~10s de inatividade)
  const dSono = await esperar(win, d => d.vivo && d.vivo.interno === 'dormindo', 25000, 'sono');
  console.log('[DIAG@sono]', JSON.stringify(dSono));
  await ultimoFrame(win, '02-dormindo-fab', 'f.w<60');

  // toque no FAB real
  await evalJs(win, `(function(){
    var fab = document.getElementById('cdsCopilotoFab');
    if (!fab) return 'sem fab';
    fab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    fab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return 'ok';
  })()`).then(r => console.log('[CLICK]', r));

  const dWake = await esperar(win, d => d.vivo && (d.vivo.interno === 'despertando' || d.vivo.interno === 'acordado'), 8000, 'waking');
  console.log('[DIAG@waking]', JSON.stringify(dWake));
  await sleep(1200); // deixa a animação de waking avançar alguns frames
  await ultimoFrame(win, '03-acordando-fab', 'f.w<60');

  try { win.focus(); } catch (e) { /* noop */ }
  const dFim = await esperar(win, d => d.vivo && d.vivo.interno === 'acordado', 18000, 'acordado');
  console.log('[DIAG@acordado]', JSON.stringify(dFim));
  await ultimoFrame(win, '04-acordado-fab', 'f.w<60');

  const timeline = await evalJs(win, 'window.__vivoTimeline || []');
  console.log('[VIVO-TIMELINE]', JSON.stringify(timeline));
  fs.writeFileSync(path.join(OUT, 'vivo-timeline.json'), JSON.stringify(timeline, null, 1));

  const pageLogs = await evalJs(win, '(window.__homolog && window.__homolog.logs || []).slice(-40)');
  console.log('[PAGE-LOGS-FIM]', JSON.stringify(pageLogs, null, 1));

  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, '99-pdv-real.png'), img.toPNG());
  console.log('[SHOT] 99-pdv-real.png');

  console.log('[FIM] homologação concluída');
  app.exit(0);
}).catch(e => { console.error('[FATAL]', e); app.exit(1); });
