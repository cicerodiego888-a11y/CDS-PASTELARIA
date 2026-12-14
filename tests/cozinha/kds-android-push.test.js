'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

const {
  chaveEventoDespacho,
  garantirSchemaPush,
  notificarNovoDespacho
} = require('../../backend/services/cozinha/CozinhaPushNotificacaoService');

function abrirDb() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => (err ? reject(err) : resolve(db)));
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function fecharDb(db) {
  return new Promise((resolve, reject) => db.close((err) => (err ? reject(err) : resolve())));
}

async function preparar() {
  const db = await abrirDb();
  await run(db, `CREATE TABLE configuracoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chave VARCHAR(100) UNIQUE NOT NULL,
    valor TEXT,
    tipo VARCHAR(50),
    descricao TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_unidades (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, codigo TEXT, ativo INTEGER
  )`);
  await run(db, `CREATE TABLE cozinha_rodadas (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER
  )`);
  await run(db, `CREATE TABLE cozinha_notificacoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    empresa_id INTEGER NOT NULL,
    unidade_id INTEGER NOT NULL,
    rodada_id INTEGER NOT NULL,
    evento_chave TEXT NOT NULL,
    modo TEXT NOT NULL,
    destinatario_usuario_id INTEGER,
    broadcast INTEGER NOT NULL DEFAULT 0,
    estado TEXT NOT NULL DEFAULT 'GERADA',
    assumida_por INTEGER,
    assumida_em TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT
  )`);
  await run(db, `CREATE UNIQUE INDEX ux_cozinha_notificacoes_evento
    ON cozinha_notificacoes(evento_chave)`);
  await run(db, 'INSERT INTO cozinha_unidades (id, empresa_id, codigo, ativo) VALUES (2, 1, \'LOJA\', 1)');
  await run(db, 'INSERT INTO cozinha_rodadas (id, empresa_id, unidade_id) VALUES (8, 1, 2)');
  await garantirSchemaPush(db);
  return db;
}

test('chave de evento push é estável por empresa+rodada', () => {
  assert.equal(chaveEventoDespacho(1, 8), 'PUSH:DESPACHO:1:8');
});

test('notificarNovoDespacho deduplica pela mesma rodada', async () => {
  const db = await preparar();
  try {
    const a = await notificarNovoDespacho({
      empresaId: 1,
      unidadeId: 2,
      rodadaId: 8,
      pedidoId: 10,
      mesa: '01'
    }, { db });
    assert.equal(a.success, true);
    assert.equal(a.duplicada, false);

    const b = await notificarNovoDespacho({
      empresaId: 1,
      unidadeId: 2,
      rodadaId: 8,
      pedidoId: 10,
      mesa: '01'
    }, { db });
    assert.equal(b.success, true);
    assert.equal(b.duplicada, true);
    assert.equal(b.enviados, 0);
  } finally {
    await fecharDb(db);
  }
});

test('artefatos PWA/SW/push do KDS existem e estão referenciados', () => {
  const raiz = path.join(__dirname, '../..');
  assert.ok(fs.existsSync(path.join(raiz, 'frontend/erp/kds-sw.js')));
  assert.ok(fs.existsSync(path.join(raiz, 'frontend/erp/manifest-kds.webmanifest')));
  assert.ok(fs.existsSync(path.join(raiz, 'frontend/erp/js/cozinha-kds-push.js')));

  const indexHtml = fs.readFileSync(path.join(raiz, 'frontend/erp/index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(raiz, 'frontend/erp/js/app.js'), 'utf8');
  const kdsJs = fs.readFileSync(path.join(raiz, 'frontend/erp/js/cozinha-kds.js'), 'utf8');
  const rotas = fs.readFileSync(path.join(raiz, 'backend/rotas/cozinha.js'), 'utf8');
  const despacho = fs.readFileSync(path.join(raiz, 'backend/services/cozinha/CozinhaDespachoPedidoService.js'), 'utf8');
  const sw = fs.readFileSync(path.join(raiz, 'frontend/erp/kds-sw.js'), 'utf8');

  assert.match(indexHtml, /manifest-kds\.webmanifest/);
  assert.match(appJs, /cozinha-kds-push\.js/);
  assert.match(kdsJs, /CozinhaKdsPush|pushApi/);
  assert.match(kdsJs, /ligarReconexao|visibility/);
  assert.match(rotas, /\/push\/vapid-public-key/);
  assert.match(rotas, /\/push\/subscribe/);
  assert.match(despacho, /dispararAposDespacho/);
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /showNotification/);
  assert.match(sw, /notificationclick/);
});

test('web-push está instalado', () => {
  const pkg = require('../../package.json');
  assert.ok(pkg.dependencies && pkg.dependencies['web-push']);
  assert.doesNotThrow(() => require('web-push'));
});
