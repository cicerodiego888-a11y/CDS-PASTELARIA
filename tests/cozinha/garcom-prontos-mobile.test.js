'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

const {
  listarProntosGarcom,
  avaliarPrioridade,
  PRIORIDADE_MS
} = require('../../backend/services/cozinha/CozinhaGarcomProntosService');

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

async function preparar({
  operadorPedidoId = 3,
  prontoEm = '2026-12-13T20:00:00Z',
  origemCanal = 'MOBILE'
} = {}) {
  const db = await abrirDb();
  await run(db, 'CREATE TABLE empresas (id INTEGER PRIMARY KEY)');
  await run(db, 'CREATE TABLE mesas (id INTEGER PRIMARY KEY, empresa_id INTEGER, numero TEXT)');
  await run(db, `CREATE TABLE pedidos (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, codigo TEXT, status TEXT,
    operador_id INTEGER, origem_canal TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_comandas (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, numero_comanda TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_rodadas (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, mesa_id INTEGER,
    numero_rodada INTEGER, estado_preparacao TEXT, enviada_em TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_itens (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, rodada_id INTEGER,
    comanda_id INTEGER, pedido_id INTEGER, pedido_item_id INTEGER, tipo_item TEXT,
    estado_preparacao TEXT, produto_nome_snapshot TEXT, observacoes_snapshot TEXT,
    qty_solicitada_millis INTEGER, pronto_em TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_retirada_itens (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, pedido_id INTEGER,
    pedido_item_id INTEGER, cozinha_item_id INTEGER, rodada_id INTEGER,
    tipo_evento TEXT, qty_millis INTEGER
  )`);
  await run(db, `CREATE TABLE cozinha_cancelamento_itens (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, pedido_id INTEGER,
    pedido_item_id INTEGER, cozinha_item_id INTEGER, rodada_id INTEGER,
    tipo_evento TEXT, qty_millis INTEGER
  )`);
  await run(db, `CREATE TABLE cozinha_bebida_entregas (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, cozinha_item_id INTEGER,
    rodada_id INTEGER, qty_entregue_millis INTEGER
  )`);
  await run(db, 'INSERT INTO empresas (id) VALUES (1)');
  await run(db, 'INSERT INTO mesas (id, empresa_id, numero) VALUES (8, 1, 8)');
  await run(db, `INSERT INTO pedidos (id, empresa_id, codigo, status, operador_id, origem_canal)
    VALUES (10, 1, 'PED-10', 'PEDIDO', ?, ?)`, [operadorPedidoId, origemCanal]);
  await run(db, `INSERT INTO cozinha_comandas (id, empresa_id, numero_comanda) VALUES (1, 1, '001')`);
  await run(db, `INSERT INTO cozinha_rodadas
    (id, empresa_id, unidade_id, mesa_id, numero_rodada, estado_preparacao, enviada_em)
    VALUES (1, 1, 2, 8, 1, 'PRONTA', '2026-12-13T20:00:00Z')`);
  await run(db, `INSERT INTO cozinha_itens
    (id, empresa_id, unidade_id, rodada_id, comanda_id, pedido_id, pedido_item_id, tipo_item,
     estado_preparacao, produto_nome_snapshot, observacoes_snapshot, qty_solicitada_millis, pronto_em)
    VALUES (50, 1, 2, 1, 1, 10, 100, 'PASTEL', 'PRONTO', 'Pastel do Cheff', 'Sem cebola', 2000, ?)`,
  [prontoEm]);
  return db;
}

test('avaliarPrioridade MOBILE: dono vê na janela; outro só após 60s', () => {
  const prontoEm = '2026-12-13T20:00:00.000Z';
  const inicio = Date.parse(prontoEm);
  const noMeio = avaliarPrioridade({
    operadorPedidoId: 3,
    prontoEm,
    agoraMs: inicio + 30_000,
    operadorSessaoId: 3,
    origemCanal: 'MOBILE',
    origemCanalDisponivel: true
  });
  assert.equal(noMeio.visivel, true);
  assert.equal(noMeio.exclusivo, true);

  const outroNoMeio = avaliarPrioridade({
    operadorPedidoId: 3,
    prontoEm,
    agoraMs: inicio + 30_000,
    operadorSessaoId: 9,
    origemCanal: 'MOBILE',
    origemCanalDisponivel: true
  });
  assert.equal(outroNoMeio.visivel, false);
  assert.equal(outroNoMeio.exclusivo, true);

  const outroDepois = avaliarPrioridade({
    operadorPedidoId: 3,
    prontoEm,
    agoraMs: inicio + PRIORIDADE_MS + 1,
    operadorSessaoId: 9,
    origemCanal: 'MOBILE',
    origemCanalDisponivel: true
  });
  assert.equal(outroDepois.visivel, true);
  assert.equal(outroDepois.liberado_equipe, true);
});

test('avaliarPrioridade EQUIPE/PC: equipe vê na hora mesmo com operador_id', () => {
  const prontoEm = '2026-12-13T20:00:00.000Z';
  const inicio = Date.parse(prontoEm);
  const equipe = avaliarPrioridade({
    operadorPedidoId: 99,
    prontoEm,
    agoraMs: inicio + 5_000,
    operadorSessaoId: 9,
    origemCanal: 'EQUIPE',
    origemCanalDisponivel: true
  });
  assert.equal(equipe.visivel, true);
  assert.equal(equipe.exclusivo, false);
  assert.equal(equipe.liberado_equipe, true);
});

test('garçom dono lista item na janela exclusiva', async () => {
  const prontoEm = '2026-12-13T20:00:00.000Z';
  const db = await preparar({ operadorPedidoId: 3, prontoEm });
  try {
    const out = await listarProntosGarcom({
      empresaId: 1,
      operadorId: 3,
      agoraMs: Date.parse(prontoEm) + 10_000
    }, { db });
    assert.equal(out.total, 1);
    assert.equal(out.itens[0].id, 50);
    assert.equal(out.itens[0].prioridade_garcom.eh_dono, true);
    assert.equal(out.itens[0].prioridade_garcom.exclusivo, true);
  } finally {
    await fecharDb(db);
  }
});

test('outro garçom não vê item MOBILE na janela exclusiva', async () => {
  const prontoEm = '2026-12-13T20:00:00.000Z';
  const db = await preparar({ operadorPedidoId: 3, prontoEm, origemCanal: 'MOBILE' });
  try {
    const out = await listarProntosGarcom({
      empresaId: 1,
      operadorId: 9,
      agoraMs: Date.parse(prontoEm) + 10_000
    }, { db });
    assert.equal(out.total, 0);
  } finally {
    await fecharDb(db);
  }
});

test('pedido EQUIPE/PC libera equipe imediatamente (alerta ao salão)', async () => {
  const prontoEm = '2026-12-13T20:00:00.000Z';
  const db = await preparar({ operadorPedidoId: 99, prontoEm, origemCanal: 'EQUIPE' });
  try {
    const out = await listarProntosGarcom({
      empresaId: 1,
      operadorId: 9,
      agoraMs: Date.parse(prontoEm) + 2_000
    }, { db });
    assert.equal(out.total, 1);
    assert.equal(out.itens[0].prioridade_garcom.liberado_equipe, true);
    assert.equal(out.itens[0].prioridade_garcom.exclusivo, false);
    assert.equal(out.itens[0].origem_canal, 'EQUIPE');
  } finally {
    await fecharDb(db);
  }
});

test('outro garçom vê item MOBILE após 60s', async () => {
  const prontoEm = '2026-12-13T20:00:00.000Z';
  const db = await preparar({ operadorPedidoId: 3, prontoEm, origemCanal: 'MOBILE' });
  try {
    const out = await listarProntosGarcom({
      empresaId: 1,
      operadorId: 9,
      agoraMs: Date.parse(prontoEm) + PRIORIDADE_MS + 5_000
    }, { db });
    assert.equal(out.total, 1);
    assert.equal(out.itens[0].prioridade_garcom.liberado_equipe, true);
    assert.equal(out.itens[0].prioridade_garcom.eh_dono, false);
  } finally {
    await fecharDb(db);
  }
});

test('item já retirado não aparece no feed do garçom', async () => {
  const db = await preparar();
  try {
    await run(db, `INSERT INTO cozinha_retirada_itens
      (empresa_id, unidade_id, pedido_id, pedido_item_id, cozinha_item_id, rodada_id, tipo_evento, qty_millis)
      VALUES (1, 2, 10, 100, 50, 1, 'RETIRADA_CONFIRMADA', 2000)`);
    const out = await listarProntosGarcom({ empresaId: 1, operadorId: 3 }, { db });
    assert.equal(out.total, 0);
  } finally {
    await fecharDb(db);
  }
});

test('mobile garçom e mesas carregam o módulo de prontos e gate de PDV', () => {
  const raiz = path.join(__dirname, '../..');
  const mesasJs = fs.readFileSync(path.join(raiz, 'frontend/mobile-mesas/mobile-mesas.js'), 'utf8');
  const mesasHtml = fs.readFileSync(path.join(raiz, 'frontend/mobile-mesas/index.html'), 'utf8');
  const inicioJs = fs.readFileSync(path.join(raiz, 'frontend/mobile/mobile-inicio.js'), 'utf8');
  const inicioHtml = fs.readFileSync(path.join(raiz, 'frontend/mobile/index.html'), 'utf8');
  const rotas = fs.readFileSync(path.join(raiz, 'backend/rotas/cozinha.js'), 'utf8');
  const prontosJs = fs.readFileSync(path.join(raiz, 'frontend/mobile/mobile-garcom-prontos.js'), 'utf8');
  assert.match(mesasHtml, /mobile-garcom-prontos\.js/);
  assert.match(inicioHtml, /mobile-garcom-prontos\.js/);
  assert.match(mesasJs, /podeAbrirPDV/);
  assert.match(mesasJs, /MobileGarcomProntos/);
  assert.match(inicioJs, /MobileGarcomProntos/);
  assert.match(rotas, /\/garcom\/prontos/);
  assert.match(rotas, /\/garcom\/itens\/:id\/retirar/);
  assert.match(prontosJs, /ALERTA_SONORO_MS\s*=\s*20000/);
  assert.match(prontosJs, /manterAudioVivo/);
  assert.match(prontosJs, /visibilitychange/);
});
