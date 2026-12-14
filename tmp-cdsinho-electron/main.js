'use strict';
// Harness Electron — mesmas flags do caminho real do PDV (electron-common.js),
// exceto '--disable-software-rasterizer' (a correção testada).
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-features', 'UseSkiaRenderer');
app.commandLine.appendSwitch('disable-http-cache');

const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });

const URL = 'http://127.0.0.1:3999/tmp-cdsinho-harness.html';
let win = null;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function evalJs(code) {
  try { return await win.webContents.executeJavaScript(code); }
  catch (e) { return { erro: String(e) }; }
}

async function diag() { return evalJs('window.__diag && window.__diag()'); }

async function ultimoFrame(nome, filtro) {
  const f = await evalJs(`(function(){
    var a = (window.__frames || []).filter(function(f){ return ${filtro || 'true'}; });
    return a.length ? a[a.length - 1] : null;
  })()`);
  if (f && f.url) {
    const b64 = f.url.replace(/^data:image\/png;base64,/, '');
    fs.writeFileSync(path.join(OUT, nome + '.png'), Buffer.from(b64, 'base64'));
    console.log('[FRAME]', nome, f.w + 'x' + f.h, 't=' + f.t);
  } else {
    console.log('[FRAME]', nome, 'indisponível');
  }
  return f;
}

async function esperar(condFn, timeoutMs, rotulo) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const d = await diag();
    if (condFn(d)) return d;
    await sleep(400);
  }
  console.log('[TIMEOUT]', rotulo);
  return diag();
}

app.whenReady().then(async () => {
  win = new BrowserWindow({
    width: 900, height: 700, show: true,
    alwaysOnTop: true,
    title: 'CDSinho Harness',
    webPreferences: { contextIsolation: true }
  });
  win.webContents.on('console-message', (e, level, msg) => {
    if (level >= 2) console.log('[PAGE:' + level + ']', msg);
  });

  await win.loadURL(URL);
  console.log('[ELECTRON] página carregada');

  const dPronto = await esperar(
    d => d && d.slotPronto && d.canvasExiste && d.renderStats && d.renderStats.count > 5,
    40000, 'pronto'
  );
  console.log('[DIAG@pronto]', JSON.stringify(dPronto));
  if (!dPronto || !dPronto.canvasExiste || dPronto.fallbackDisplay !== 'none') {
    console.log('[FALHA] mascote não ficou pronto — evidência do fallback');
    await ultimoFrame('00-falha');
    app.exit(2);
    return;
  }

  // FPS efetivo por 3s (ambas as instâncias)
  const s0 = (await diag()).renderStats;
  const r0 = await evalJs('window.__rafCount || 0');
  await sleep(3000);
  const s1 = (await diag()).renderStats;
  const r1 = await evalJs('window.__rafCount || 0');
  const fps = s1 && s0 ? (s1.count - s0.count) / 3 : null;
  console.log('[FPS] renders/s total =', fps && fps.toFixed(1),
    '| RAF/s =', ((r1 - r0) / 3).toFixed(1),
    '| avg render ms =', s1 && s1.avgMs, '| max ms =', s1 && s1.maxMs);

  await ultimoFrame('01-idle-fab', 'f.w===22&&f.h===72');
  await ultimoFrame('01b-idle-nfce', 'f.w===41&&f.h===150');
  await sleep(500);

  // Esperar sono (inatividade 10s a partir do vínculo do Vivo)
  const dSono = await esperar(d => d.vivo && d.vivo.interno === 'dormindo', 20000, 'sono');
  console.log('[DIAG@sono]', JSON.stringify(dSono));
  await ultimoFrame('02-dormindo-fab', 'f.w===22&&f.h===72');
  await ultimoFrame('02b-dormindo-nfce', 'f.w===41&&f.h===150');

  // Toque no FAB → waking → idle
  await evalJs(`(function(){
    var fab = document.getElementById('cdsCopilotoFab');
    if (!fab) return 'sem fab';
    fab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    fab.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return 'ok';
  })()`).then(r => console.log('[CLICK]', r));

  const dWake = await esperar(d => d.vivo && (d.vivo.interno === 'despertando' || d.vivo.interno === 'acordado'), 8000, 'waking');
  console.log('[DIAG@waking]', JSON.stringify(dWake));
  await ultimoFrame('03-acordando-fab', 'f.w===22&&f.h===72');

  try { win.focus(); } catch (e) { /* noop */ }
  const dFim = await esperar(d => d.vivo && d.vivo.interno === 'acordado', 15000, 'acordado');
  console.log('[DIAG@acordado]', JSON.stringify(dFim));
  await ultimoFrame('04-acordado-fab', 'f.w===22&&f.h===72');

  const timeline = await evalJs('window.__vivoTimeline || []');
  console.log('[VIVO-TIMELINE]', JSON.stringify(timeline));
  fs.writeFileSync(path.join(OUT, 'vivo-timeline.json'), JSON.stringify(timeline, null, 2));

  const framesCount = await evalJs('(window.__frames||[]).length');
  console.log('[FRAMES] capturados =', framesCount);
  const sizes = await evalJs(`(function(){var m={};(window.__frames||[]).forEach(function(f){var k=f.w+'x'+f.h;m[k]=(m[k]||0)+1});return m})()`);
  console.log('[FRAME-SIZES]', JSON.stringify(sizes));

  const pix = await evalJs('window.__pixelStats || []');
  fs.writeFileSync(path.join(OUT, 'pixel-stats.json'), JSON.stringify(pix, null, 1));
  // resume: ranges de hash por janela de tempo para provar mudança de pose
  const porTam = {};
  pix.forEach(p => { (porTam[p.w + 'x' + p.h] = porTam[p.w + 'x' + p.h] || []).push(p); });
  Object.keys(porTam).forEach(k => {
    const arr = porTam[k];
    const hashes = [...new Set(arr.map(p => p.hash))];
    console.log('[PIXELS]', k, 'amostras=' + arr.length,
      'hashesDistintos=' + hashes.length,
      'opaqueMedio=' + (arr.reduce((a, p) => a + p.opaque, 0) / arr.length).toFixed(0));
  });

  console.log('[FIM] ok');
  app.exit(0);
}).catch(e => { console.error('[ELECTRON][FATAL]', e); app.exit(1); });
