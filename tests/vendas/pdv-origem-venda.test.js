/**
 * PDV — origem da venda (cadastro, resolução, cupom interno).
 * Isolamento: sqlite :memory:. Sem SEFAZ / vendas reais.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const {
  garantirSchemaOrigensVendaAsync,
  ORIGENS_PADRAO
} = require('../../backend/services/vendas/origensVendaSchema');
const OrigemVenda = require('../../backend/services/vendas/OrigemVendaService');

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

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function fecharDb(db) {
  return new Promise((resolve, reject) => db.close((err) => (err ? reject(err) : resolve())));
}

async function preparar() {
  const db = await abrirDb();
  await run(db, 'CREATE TABLE empresas (id INTEGER PRIMARY KEY, nome_fantasia TEXT)');
  await run(db, `CREATE TABLE vendas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    empresa_id INTEGER,
    total REAL
  )`);
  await run(db, 'INSERT INTO empresas (id, nome_fantasia) VALUES (1, ?)', ['PASTELARIA DO CHEFF - MATRIZ']);
  await garantirSchemaOrigensVendaAsync(db);
  return db;
}

test('seed inicial cria as cinco origens padrão ativas', async () => {
  const db = await preparar();
  try {
    const lista = await OrigemVenda.listarOrigens(db, 1);
    assert.equal(lista.length, ORIGENS_PADRAO.length);
    assert.deepEqual(
      lista.map((o) => o.codigo),
      ORIGENS_PADRAO.map((o) => o.codigo)
    );
    assert.ok(lista.every((o) => o.ativo === true));
  } finally {
    await fecharDb(db);
  }
});

test('loja física resolve automaticamente o código 01', async () => {
  const db = await preparar();
  try {
    const origem = await OrigemVenda.resolverOrigemParaVenda(db, 1, null);
    assert.equal(origem.codigo, '01');
    assert.equal(origem.nome, 'LOJA FÍSICA');
    const snap = OrigemVenda.snapshotOrigemVenda(origem);
    assert.equal(snap.origem_venda_codigo, '01');
    assert.equal(snap.origem_venda_nome, 'LOJA FÍSICA');
  } finally {
    await fecharDb(db);
  }
});

test('venda por valor aceita IFOOD e WHATSAPP ativos', async () => {
  const db = await preparar();
  try {
    const ifood = await OrigemVenda.resolverOrigemParaVenda(db, 1, '02', { exigirCodigo: true });
    assert.equal(ifood.nome, 'IFOOD');
    const zap = await OrigemVenda.resolverOrigemParaVenda(db, 1, '4', { exigirCodigo: true });
    assert.equal(zap.codigo, '04');
    assert.equal(zap.nome, 'WHATSAPP');
  } finally {
    await fecharDb(db);
  }
});

test('código inexistente e origem inativa bloqueiam a confirmação', async () => {
  const db = await preparar();
  try {
    await assert.rejects(
      () => OrigemVenda.resolverOrigemParaVenda(db, 1, '99', { exigirCodigo: true }),
      (err) => err.codigo === 'ORIGEM_NAO_ENCONTRADA'
    );
    const ifood = await OrigemVenda.obterPorCodigo(db, 1, '02');
    await OrigemVenda.inativarOrigem(db, 1, ifood.id);
    await assert.rejects(
      () => OrigemVenda.resolverOrigemParaVenda(db, 1, '02', { exigirCodigo: true }),
      (err) => err.codigo === 'ORIGEM_INATIVA' || err.codigo === 'ORIGEM_NAO_ENCONTRADA'
    );
    await assert.rejects(
      () => OrigemVenda.resolverOrigemParaVenda(db, 1, null, { exigirCodigo: true }),
      (err) => err.codigo === 'ORIGEM_CODIGO_OBRIGATORIO'
    );
  } finally {
    await fecharDb(db);
  }
});

test('snapshot da origem persiste na venda para reimpressão do cupom', async () => {
  const db = await preparar();
  try {
    const origem = await OrigemVenda.obterPorCodigo(db, 1, '02', { exigirAtiva: true });
    const snap = OrigemVenda.snapshotOrigemVenda(origem);
    await run(
      db,
      `INSERT INTO vendas (empresa_id, total, origem_venda_id, origem_venda_codigo, origem_venda_nome)
       VALUES (1, 50, ?, ?, ?)`,
      [snap.origem_venda_id, snap.origem_venda_codigo, snap.origem_venda_nome]
    );
    const venda = await get(
      db,
      'SELECT origem_venda_codigo, origem_venda_nome FROM vendas WHERE id = 1'
    );
    assert.equal(venda.origem_venda_codigo, '02');
    assert.equal(venda.origem_venda_nome, 'IFOOD');

    const cupomSrc = fs.readFileSync(
      path.join(__dirname, '../../frontend/shared/js/fiscalImpressao.js'),
      'utf8'
    );
    assert.match(cupomSrc, /origem_venda_nome/);
    assert.match(cupomSrc, /Origem:/);
    assert.doesNotMatch(cupomSrc, /infCpl|infAdFisco/);
  } finally {
    await fecharDb(db);
  }
});

test('cadastro permite editar nome e inativar sem alterar código', async () => {
  const db = await preparar();
  try {
    const criada = await OrigemVenda.cadastrarOrigem(db, 1, {
      codigo: '06',
      nome: 'Marketplace Teste'
    });
    assert.equal(criada.codigo, '06');
    assert.equal(criada.nome, 'MARKETPLACE TESTE');
    const editada = await OrigemVenda.atualizarOrigem(db, 1, criada.id, {
      nome: 'Marketplace Atualizado',
      ativo: true
    });
    assert.equal(editada.nome, 'MARKETPLACE ATUALIZADO');
    await assert.rejects(
      () => OrigemVenda.atualizarOrigem(db, 1, criada.id, { codigo: '07', nome: editada.nome }),
      (err) => err.codigo === 'ORIGEM_CODIGO_IMUTAVEL'
    );
  } finally {
    await fecharDb(db);
  }
});
