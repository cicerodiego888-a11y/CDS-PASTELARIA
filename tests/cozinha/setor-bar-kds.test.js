'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

const {
  SETORES,
  tiposDoSetor,
  setorDoTipoItem,
  itemPertenceAoSetor,
  sugerirSetorPorCodigoUnidade
} = require('../../backend/services/cozinha/cozinhaSetores');
const { listarPainelPreparacao } = require('../../backend/services/cozinha/CozinhaKdsPainelService');
const { setoresDaComanda, setorDoItem } = require('../../backend/services/cozinha/CozinhaComandaRenderer');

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

async function prepararPedidoMisto() {
  const db = await abrirDb();
  await run(db, 'CREATE TABLE empresas (id INTEGER PRIMARY KEY)');
  await run(db, 'CREATE TABLE mesas (id INTEGER PRIMARY KEY, empresa_id INTEGER, numero TEXT)');
  await run(db, `CREATE TABLE pedidos (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, codigo TEXT, status TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_comandas (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, numero_comanda TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_unidades (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, codigo TEXT, ativo INTEGER
  )`);
  await run(db, `CREATE TABLE cozinha_rodadas (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, mesa_id INTEGER,
    atendimento_id INTEGER, numero_rodada INTEGER, sequencia_global INTEGER,
    estado_preparacao TEXT, enviada_em TEXT, operador_envio_id INTEGER,
    retirada_estado TEXT, retirada_em TEXT, retirada_por INTEGER,
    cancelamento_motivo TEXT, cancelamento_justificativa TEXT,
    cancelamento_por INTEGER, cancelamento_em TEXT, cancelamento_etapa TEXT,
    turno_id INTEGER, created_at TEXT, updated_at TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_itens (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER, rodada_id INTEGER,
    comanda_id INTEGER, pedido_id INTEGER, pedido_item_id INTEGER, produto_id INTEGER,
    tipo_item TEXT, estado_preparacao TEXT, produto_nome_snapshot TEXT,
    observacoes_snapshot TEXT, sequencia_global INTEGER,
    qty_solicitada_millis INTEGER, qty_preparada_millis INTEGER, qty_cancelada_millis INTEGER,
    motivo_cancelamento TEXT, operador_cancelamento_id INTEGER, cancelado_em TEXT,
    created_at TEXT, updated_at TEXT
  )`);
  await run(db, `CREATE TABLE cozinha_eventos_outbox (
    id INTEGER PRIMARY KEY, empresa_id INTEGER, unidade_id INTEGER,
    tipo TEXT, payload_json TEXT, created_at TEXT
  )`);
  await run(db, 'INSERT INTO empresas (id) VALUES (1)');
  await run(db, 'INSERT INTO mesas (id, empresa_id, numero) VALUES (1, 1, 1)');
  await run(db, 'INSERT INTO pedidos (id, empresa_id, codigo, status) VALUES (10, 1, \'PED-10\', \'PEDIDO\')');
  await run(db, 'INSERT INTO cozinha_comandas (id, empresa_id, numero_comanda) VALUES (1, 1, \'001\')');
  await run(db, 'INSERT INTO cozinha_unidades (id, empresa_id, codigo, ativo) VALUES (2, 1, \'LOJA\', 1)');
  await run(db, `INSERT INTO cozinha_rodadas
    (id, empresa_id, unidade_id, mesa_id, numero_rodada, sequencia_global, estado_preparacao,
     enviada_em, retirada_estado, created_at, updated_at)
    VALUES (1, 1, 2, 1, 1, 1, 'EM_PREPARACAO', '2026-12-14T00:00:00Z', 'PENDENTE',
            '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z')`);
  await run(db, `INSERT INTO cozinha_itens
    (id, empresa_id, unidade_id, rodada_id, comanda_id, pedido_id, pedido_item_id, tipo_item,
     estado_preparacao, produto_nome_snapshot, observacoes_snapshot, sequencia_global,
     qty_solicitada_millis, qty_preparada_millis, qty_cancelada_millis, created_at, updated_at)
    VALUES
    (1, 1, 2, 1, 1, 10, 100, 'PASTEL', 'AGUARDANDO', 'Pastel do Cheff', NULL, 1,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z'),
    (2, 1, 2, 1, 1, 10, 101, 'BEBIDA', 'AGUARDANDO', 'COCA COLA', NULL, 2,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z')`);
  return db;
}

test('mapa de setores: BEBIDA→BAR, PASTEL/OUTRO→COZINHA', () => {
  assert.equal(setorDoTipoItem('BEBIDA'), SETORES.BAR);
  assert.equal(setorDoTipoItem('PASTEL'), SETORES.COZINHA);
  assert.equal(setorDoTipoItem('OUTRO'), SETORES.COZINHA);
  assert.deepEqual(tiposDoSetor('BAR'), ['BEBIDA']);
  assert.deepEqual(tiposDoSetor('COZINHA'), ['PASTEL', 'OUTRO']);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'BEBIDA' }, 'BAR'), true);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'BEBIDA' }, 'COZINHA'), false);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'PASTEL' }, 'COZINHA'), true);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'PASTEL' }, 'BAR'), false);
});

test('sugestão de setor pelo código da unidade', () => {
  assert.equal(sugerirSetorPorCodigoUnidade('BAR'), 'BAR');
  assert.equal(sugerirSetorPorCodigoUnidade('BAR-01'), 'BAR');
  assert.equal(sugerirSetorPorCodigoUnidade('COZINHA'), 'COZINHA');
  assert.equal(sugerirSetorPorCodigoUnidade('LOJA'), 'COZINHA');
});

test('comanda divide pedido misto em COZINHA e BAR sem duplicar', () => {
  const snapshot = {
    itens: [
      { nome: 'Pastel', tipo_item: 'PASTEL', qty_solicitada_millis: 1000 },
      { nome: 'Refri', tipo_item: 'BEBIDA', qty_solicitada_millis: 1000 }
    ]
  };
  assert.deepEqual(setoresDaComanda(snapshot), ['COZINHA', 'BAR']);
  assert.equal(setorDoItem(snapshot.itens[0]), 'COZINHA');
  assert.equal(setorDoItem(snapshot.itens[1]), 'BAR');
});

test('comanda só bebidas → BAR; só pastéis → COZINHA', () => {
  assert.deepEqual(setoresDaComanda({
    itens: [{ tipo_item: 'BEBIDA', qty_solicitada_millis: 1000 }]
  }), ['BAR']);
  assert.deepEqual(setoresDaComanda({
    itens: [{ tipo_item: 'PASTEL', qty_solicitada_millis: 1000 }]
  }), ['COZINHA']);
});

test('painel KDS BAR lista só bebidas; COZINHA só pastéis; sem duplicata', async () => {
  const db = await prepararPedidoMisto();
  try {
    const bar = await listarPainelPreparacao({
      empresaId: 1,
      unidadeId: 2,
      setor_kds: 'BAR',
      incluir_cancelados: true
    }, { db });
    const tiposBar = (bar.rodadas || []).flatMap((r) => r.itens.map((i) => i.tipo_item));
    assert.deepEqual(tiposBar, ['BEBIDA']);
    assert.equal(bar.setor_kds, 'BAR');

    const cozinha = await listarPainelPreparacao({
      empresaId: 1,
      unidadeId: 2,
      setor_kds: 'COZINHA',
      incluir_cancelados: true
    }, { db });
    const tiposCozinha = (cozinha.rodadas || []).flatMap((r) => r.itens.map((i) => i.tipo_item));
    assert.deepEqual(tiposCozinha, ['PASTEL']);
    assert.equal(cozinha.setor_kds, 'COZINHA');

    const idsBar = new Set((bar.rodadas || []).flatMap((r) => r.itens.map((i) => i.item_id || i.id)));
    const idsCozinha = new Set((cozinha.rodadas || []).flatMap((r) => r.itens.map((i) => i.item_id || i.id)));
    for (const id of idsBar) assert.equal(idsCozinha.has(id), false);
  } finally {
    await fecharDb(db);
  }
});

test('sessão e KDS expõem setor_kds no contrato', () => {
  const raiz = path.join(__dirname, '../..');
  const sessao = fs.readFileSync(path.join(raiz, 'backend/services/cozinha/CozinhaSessaoUnidadeService.js'), 'utf8');
  const rota = fs.readFileSync(path.join(raiz, 'backend/rotas/cozinha.js'), 'utf8');
  const kds = fs.readFileSync(path.join(raiz, 'frontend/erp/js/cozinha-kds.js'), 'utf8');
  assert.match(sessao, /setor_kds/);
  assert.match(rota, /setorKdsDaSessao|setor_kds|resolverSetorKdsReq/);
  assert.match(kds, /setor_kds/);
  assert.match(kds, /BAR \(bebidas\)/);
  assert.match(kds, /Unidade já claimada: BAR e COZINHA podem abrir juntos/);
});
