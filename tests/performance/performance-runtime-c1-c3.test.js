'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const { criarCacheLicenca } = require(path.join(ROOT, 'backend/services/LicencaRuntimeCacheService.js'));
const licencaServiceSrc = fs.readFileSync(path.join(ROOT, 'backend/services/licencaService.js'), 'utf8');
const verificarLicencaSrc = fs.readFileSync(path.join(ROOT, 'backend/services/verificarLicenca.js'), 'utf8');
const routeSrc = fs.readFileSync(path.join(ROOT, 'backend/rotas/licenca.js'), 'utf8');

test('C1: cache usa 45 segundos e atende concorrência pela mesma carga', async () => {
  let agora = 1000;
  let cargas = 0;
  const cache = criarCacheLicenca({ ttlMs: 45 * 1000, agora: () => agora });
  const carregar = async () => {
    cargas += 1;
    return { codigo_licenca: 'LICENCA-VALIDA', status: 'ativa' };
  };

  const valores = await Promise.all([
    cache.obter(carregar),
    cache.obter(carregar),
    cache.obter(carregar)
  ]);
  assert.equal(cargas, 1);
  assert.ok(valores.every((v) => v.status === 'ativa'));
  assert.equal(cache.metricas().atendidasCache, 0);

  await cache.obter(carregar);
  assert.equal(cargas, 1);
  agora += 45001;
  await cache.obter(carregar);
  assert.equal(cargas, 2);
});

test('C1: invalidação força nova carga imediatamente', async () => {
  let cargas = 0;
  const cache = criarCacheLicenca({ ttlMs: 45 * 1000, agora: () => 1000 });
  await cache.obter(async () => ({ status: 'ativa', cargas: ++cargas }));
  await cache.obter(async () => ({ status: 'ativa', cargas: ++cargas }));
  assert.equal(cargas, 1);
  cache.invalidar();
  const renovada = await cache.obter(async () => ({ status: 'ativa', cargas: ++cargas }));
  assert.equal(renovada.cargas, 2);
});

test('C1: licencaService implementa TTL, invalidação e expiração recalculada', () => {
  assert.match(licencaServiceSrc, /ttlMs:\s*45\s*\*\s*1000/);
  assert.match(licencaServiceSrc, /cacheRuntimeLicenca\.invalidar/);
  assert.match(licencaServiceSrc, /cacheRuntimeLicenca\.obter/);
  assert.match(verificarLicencaSrc, /licencaService\.diasRestantes/);
  assert.match(routeSrc, /router\.post\(['"]\/ativar/);
  assert.match(licencaServiceSrc, /cacheRuntimeLicenca\.definir/);
});

test('C2: execução é agrupada em intervalos de 60 segundos', () => {
  assert.match(licencaServiceSrc, /INTERVALO_REGISTRO_EXECUCAO_MS\s*=\s*60\s*\*\s*1000/);
  assert.match(licencaServiceSrc, /ultimoRegistroExecucaoMs/);
  assert.match(licencaServiceSrc, /execucoesAgrupadas/);
  assert.match(licencaServiceSrc, /INSERT INTO licenca_execucao/);
});

test('C3: polling crítico permanece condicionado e não é removido', () => {
  const erp = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/central-entradas.js'), 'utf8');
  const pdv = fs.readFileSync(path.join(ROOT, 'frontend/pdv/js/pdv.js'), 'utf8');
  const kds = fs.readFileSync(path.join(ROOT, 'frontend/erp/js/cozinha-kds.js'), 'utf8');
  assert.match(erp, /tickerServico|tickerNotificacoes|tickerSync/);
  assert.match(pdv, /verificarStatusCaixa|intervaloHeartbeatTerminal/);
  assert.match(kds, /agendarIntervalo|setInterval/);
});

test('C2-DURABILITY: encerramento normal aguarda e persiste uma execução', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-c2-normal-'));
  const codigo = `
    (async () => {
      const db = require('./backend/database');
      await new Promise((resolve, reject) => db.whenReady((e) => e ? reject(e) : resolve()));
      const lic = require('./backend/services/licencaService');
      await lic.obterLicenca();
      const r = await lic.registrarExecucao({ force: true });
      db.get('SELECT COUNT(*) AS n FROM licenca_execucao', [], (e, row) => {
        console.log(JSON.stringify({ ok: r.ok, count: row && row.n, error: e && e.message }));
        process.exit(e ? 2 : 0);
      });
    })().catch((e) => { console.error(e); process.exit(3); });
  `;
  const r = spawnSync(process.execPath, ['-r', './tests/central-entradas/helpers/preloadIsolamentoBanco.js', '-e', codigo], {
    cwd: ROOT,
    env: { ...process.env, DB_DIR: dir, CDS_TEST_ISOLATION: '1', CDS_BLOQUEAR_BANCO_OFICIAL: '1' },
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const linha = (r.stdout || '').trim().split(/\r?\n/).pop();
  const out = JSON.parse(linha);
  assert.equal(out.ok, true);
  assert.ok(out.count >= 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('C2-DURABILITY: encerramento abrupto usa marker da licença e recuperação sem duplicidade', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-c2-abrupt-'));
  const abrupto = `
    (async () => {
      const db = require('./backend/database');
      await new Promise((resolve, reject) => db.whenReady((e) => e ? reject(e) : resolve()));
      const lic = require('./backend/services/licencaService');
      await lic.obterLicenca();
      lic.registrarExecucao({ force: true });
      setTimeout(() => process.exit(91), 5);
    })();
  `;
  const r1 = spawnSync(process.execPath, ['-r', './tests/central-entradas/helpers/preloadIsolamentoBanco.js', '-e', abrupto], {
    cwd: ROOT,
    env: { ...process.env, DB_DIR: dir, CDS_TEST_ISOLATION: '1', CDS_BLOQUEAR_BANCO_OFICIAL: '1' },
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(r1.status, 91);

  const recuperacao = `
    (async () => {
      const db = require('./backend/database');
      await new Promise((resolve, reject) => db.whenReady((e) => e ? reject(e) : resolve()));
      const lic = require('./backend/services/licencaService');
      await lic.obterLicenca();
      await lic.recuperarRegistroExecucaoPendente();
      await lic.recuperarRegistroExecucaoPendente();
      db.all('SELECT id, data_execucao FROM licenca_execucao ORDER BY id', [], (e, rows) => {
        console.log(JSON.stringify({ error: e && e.message, rows: rows || [] }));
        process.exit(e ? 2 : 0);
      });
    })().catch((e) => { console.error(e); process.exit(3); });
  `;
  const r2 = spawnSync(process.execPath, ['-r', './tests/central-entradas/helpers/preloadIsolamentoBanco.js', '-e', recuperacao], {
    cwd: ROOT,
    env: { ...process.env, DB_DIR: dir, CDS_TEST_ISOLATION: '1', CDS_BLOQUEAR_BANCO_OFICIAL: '1' },
    encoding: 'utf8',
    timeout: 30000
  });
  assert.equal(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  const linha = (r2.stdout || '').trim().split(/\r?\n/).pop();
  const out = JSON.parse(linha);
  assert.ifError(out.error ? new Error(out.error) : null);
  assert.ok(out.rows.length >= 1);
  const datas = out.rows.map((x) => x.data_execucao);
  assert.equal(new Set(datas).size, datas.length, 'recuperação não deve duplicar registro');
  fs.rmSync(dir, { recursive: true, force: true });
});
