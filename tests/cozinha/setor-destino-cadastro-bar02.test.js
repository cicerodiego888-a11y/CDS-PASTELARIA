'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

const {
  SETORES,
  SETORES_DESTINO_CADASTRO,
  normalizarSetorDestinoCadastro,
  resolverSetorDestinoItem,
  itemPertenceAoSetor,
  setorDoTipoItem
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

async function prepararBaseMista() {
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
    tipo_item TEXT, setor_destino TEXT, estado_preparacao TEXT, produto_nome_snapshot TEXT,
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
  // Produto COZINHA, produto BAR, insumo COZINHA, insumo BAR, NENHUM, misto sem duplicata
  await run(db, `INSERT INTO cozinha_itens
    (id, empresa_id, unidade_id, rodada_id, comanda_id, pedido_id, pedido_item_id, tipo_item,
     setor_destino, estado_preparacao, produto_nome_snapshot, observacoes_snapshot, sequencia_global,
     qty_solicitada_millis, qty_preparada_millis, qty_cancelada_millis, created_at, updated_at)
    VALUES
    (1, 1, 2, 1, 1, 10, 100, 'PASTEL', 'COZINHA', 'AGUARDANDO', 'Pastel cadastro COZINHA', NULL, 1,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z'),
    (2, 1, 2, 1, 1, 10, 101, 'PASTEL', 'BAR', 'AGUARDANDO', 'Pastel forçado BAR', NULL, 2,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z'),
    (3, 1, 2, 1, 1, 10, 102, 'OUTRO', 'COZINHA', 'AGUARDANDO', 'Insumo COZINHA', NULL, 3,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z'),
    (4, 1, 2, 1, 1, 10, 103, 'OUTRO', 'BAR', 'AGUARDANDO', 'Insumo BAR', NULL, 4,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z'),
    (5, 1, 2, 1, 1, 10, 104, 'BEBIDA', 'NENHUM', 'AGUARDANDO', 'Refri NENHUM', NULL, 5,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z'),
    (6, 1, 2, 1, 1, 10, 105, 'BEBIDA', 'BAR', 'AGUARDANDO', 'Refri BAR', NULL, 6,
     1000, 0, 0, '2026-12-14T00:00:00Z', '2026-12-14T00:00:00Z')`);
  return db;
}

test('normaliza setor_destino do cadastro', () => {
  assert.equal(normalizarSetorDestinoCadastro('cozinha'), SETORES_DESTINO_CADASTRO.COZINHA);
  assert.equal(normalizarSetorDestinoCadastro('BAR'), SETORES_DESTINO_CADASTRO.BAR);
  assert.equal(normalizarSetorDestinoCadastro('NENHUM'), SETORES_DESTINO_CADASTRO.NENHUM);
  assert.equal(normalizarSetorDestinoCadastro(''), null);
  assert.equal(normalizarSetorDestinoCadastro(null), null);
  assert.throws(() => normalizarSetorDestinoCadastro('FOGO'), /Setor de destino inválido/);
});

test('produto/insumo: cadastro prevalece sobre tipo_item', () => {
  assert.equal(resolverSetorDestinoItem({ tipo_item: 'PASTEL', setor_destino: 'BAR' }), SETORES.BAR);
  assert.equal(resolverSetorDestinoItem({ tipo_item: 'BEBIDA', setor_destino: 'COZINHA' }), SETORES.COZINHA);
  assert.equal(resolverSetorDestinoItem({ tipo_item: 'OUTRO', setor_destino: 'BAR' }), SETORES.BAR);
  assert.equal(resolverSetorDestinoItem({ tipo_item: 'OUTRO', setor_destino: 'COZINHA' }), SETORES.COZINHA);
  assert.equal(resolverSetorDestinoItem({ tipo_item: 'BEBIDA', setor_destino: 'NENHUM' }), null);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'PASTEL', setor_destino: 'BAR' }, 'BAR'), true);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'PASTEL', setor_destino: 'BAR' }, 'COZINHA'), false);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'BEBIDA', setor_destino: 'NENHUM' }, 'BAR'), false);
  assert.equal(itemPertenceAoSetor({ tipo_item: 'BEBIDA', setor_destino: 'NENHUM' }, 'COZINHA'), false);
});

test('sem setor_destino no cadastro, mantém fallback BAR-01 por tipo', () => {
  assert.equal(resolverSetorDestinoItem({ tipo_item: 'BEBIDA' }), SETORES.BAR);
  assert.equal(resolverSetorDestinoItem({ tipo_item: 'PASTEL' }), SETORES.COZINHA);
  assert.equal(setorDoTipoItem('OUTRO'), SETORES.COZINHA);
});

test('comanda mista usa setor_destino e não duplica; NENHUM fica de fora', () => {
  const snapshot = {
    itens: [
      { nome: 'Pastel', tipo_item: 'PASTEL', setor_destino: 'COZINHA', qty_solicitada_millis: 1000 },
      { nome: 'Pastel BAR', tipo_item: 'PASTEL', setor_destino: 'BAR', qty_solicitada_millis: 1000 },
      { nome: 'Insumo BAR', tipo_item: 'OUTRO', setor_destino: 'BAR', qty_solicitada_millis: 1000 },
      { nome: 'Nada', tipo_item: 'BEBIDA', setor_destino: 'NENHUM', qty_solicitada_millis: 1000 }
    ]
  };
  assert.deepEqual(setoresDaComanda(snapshot), ['COZINHA', 'BAR']);
  assert.equal(setorDoItem(snapshot.itens[0]), 'COZINHA');
  assert.equal(setorDoItem(snapshot.itens[1]), 'BAR');
  assert.equal(setorDoItem(snapshot.itens[2]), 'BAR');
  assert.equal(setorDoItem(snapshot.itens[3]), null);
});

test('painel KDS respeita setor_destino: produto/insumo BAR e COZINHA; NENHUM fora; sem duplicata', async () => {
  const db = await prepararBaseMista();
  try {
    const bar = await listarPainelPreparacao({
      empresaId: 1,
      unidadeId: 2,
      setor_kds: 'BAR',
      incluir_cancelados: true
    }, { db });
    const nomesBar = (bar.rodadas || []).flatMap((r) => r.itens.map((i) => i.produto_nome_snapshot || i.nome));
    assert.deepEqual(nomesBar.sort(), ['Insumo BAR', 'Pastel forçado BAR', 'Refri BAR'].sort());
    assert.ok(!nomesBar.includes('Refri NENHUM'));
    assert.ok(!nomesBar.includes('Pastel cadastro COZINHA'));

    const cozinha = await listarPainelPreparacao({
      empresaId: 1,
      unidadeId: 2,
      setor_kds: 'COZINHA',
      incluir_cancelados: true
    }, { db });
    const nomesCozinha = (cozinha.rodadas || []).flatMap((r) => r.itens.map((i) => i.produto_nome_snapshot || i.nome));
    assert.deepEqual(nomesCozinha.sort(), ['Insumo COZINHA', 'Pastel cadastro COZINHA'].sort());
    assert.ok(!nomesCozinha.includes('Pastel forçado BAR'));
    assert.ok(!nomesCozinha.includes('Refri NENHUM'));

    const idsBar = new Set((bar.rodadas || []).flatMap((r) => r.itens.map((i) => i.item_id || i.id)));
    const idsCozinha = new Set((cozinha.rodadas || []).flatMap((r) => r.itens.map((i) => i.item_id || i.id)));
    for (const id of idsBar) assert.equal(idsCozinha.has(id), false);
  } finally {
    await fecharDb(db);
  }
});

test('snapshot no item isola alteração posterior do cadastro (contrato)', () => {
  const despacho = fs.readFileSync(
    path.join(__dirname, '../../backend/services/cozinha/CozinhaDespachoService.js'),
    'utf8'
  );
  assert.match(despacho, /setor_destino/);
  assert.match(despacho, /setor_destino_cadastro/);
  assert.match(despacho, /normalizarSetorDestinoCadastro/);
});

test('UI e schema de produtos/insumos expõem Setor de destino', () => {
  const raiz = path.join(__dirname, '../..');
  const ui = fs.readFileSync(path.join(raiz, 'frontend/erp/js/produtos.js'), 'utf8');
  const db = fs.readFileSync(path.join(raiz, 'backend/database.js'), 'utf8');
  const schema = fs.readFileSync(path.join(raiz, 'backend/utils/cozinhaSchema.js'), 'utf8');
  assert.match(ui, /id="setor_destino"/);
  assert.match(ui, /Destino no KDS|Para onde este item vai/);
  assert.match(ui, /setor_destino:/);
  assert.match(db, /ALTER TABLE produtos ADD COLUMN setor_destino/);
  assert.match(schema, /setor_destino/);
});
