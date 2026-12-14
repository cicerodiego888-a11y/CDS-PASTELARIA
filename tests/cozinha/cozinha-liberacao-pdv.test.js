'use strict';

/**
 * Liberação Pedido → PDV (PEDIDOS-02).
 * A geração de venda não depende mais do estágio de preparação, retirada
 * pelo garçom, ledger da cozinha ou eventos de retirada. Permanecem apenas
 * as validações comerciais (existência, empresa, cancelamento, itens válidos).
 * Banco temporário (:memory:) isolado. Não usa banco oficial nem executa vendas.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-cozinha-pdv-liberacao-'));
process.env.DB_DIR = dbDir;
process.env.CDS_TEST_ISOLATION = '1';
process.env.CDS_BLOQUEAR_BANCO_OFICIAL = '1';
process.env.CDS_FORCAR_LOCAL = '1';
delete process.env.CDS_ALLOW_OFFICIAL_DB;

const { validarLiberacaoPdv } = require('../../backend/services/cozinha/CozinhaLiberacaoPdvService');

function openDb() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => {
      if (err) return reject(err);
      resolve(db);
    });
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function close(db) {
  return new Promise((resolve) => db.close(() => resolve()));
}

async function schema(db) {
  await run(db, `CREATE TABLE pedidos (
    id INTEGER PRIMARY KEY,
    empresa_id INTEGER NOT NULL,
    status TEXT DEFAULT 'PEDIDO',
    observacao TEXT
  )`);
  await run(db, `CREATE TABLE pedidos_itens (
    id INTEGER PRIMARY KEY,
    pedido_id INTEGER NOT NULL,
    empresa_id INTEGER,
    quantidade TEXT NOT NULL,
    classificacao_operacional_snapshot TEXT
  )`);
  await run(db, `
    CREATE TABLE cozinha_rodadas (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      unidade_id INTEGER NOT NULL,
      estado_preparacao TEXT NOT NULL,
      retirada_estado TEXT NOT NULL,
      retirada_em TEXT,
      retirada_por INTEGER
    )
  `);
  await run(db, `
    CREATE TABLE cozinha_itens (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      unidade_id INTEGER NOT NULL,
      pedido_id INTEGER NOT NULL,
      pedido_item_id INTEGER NOT NULL,
      rodada_id INTEGER NOT NULL,
      tipo_item TEXT NOT NULL,
      estado_preparacao TEXT NOT NULL,
      qty_solicitada_millis INTEGER NOT NULL,
      qty_cancelada_millis INTEGER NOT NULL DEFAULT 0
    )
  `);
  await run(db, `
    CREATE TABLE cozinha_bebida_entregas (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      cozinha_item_id INTEGER NOT NULL,
      qty_entregue_millis INTEGER NOT NULL
    )
  `);
  await run(db, `
    CREATE TABLE cozinha_retirada_itens (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      unidade_id INTEGER NOT NULL,
      pedido_id INTEGER NOT NULL,
      pedido_item_id INTEGER NOT NULL,
      cozinha_item_id INTEGER NOT NULL,
      rodada_id INTEGER NOT NULL,
      tipo_evento TEXT NOT NULL,
      qty_millis INTEGER NOT NULL,
      operador_id INTEGER,
      operacao_id TEXT,
      evento_origem_id INTEGER,
      justificativa TEXT
    )
  `);
  await run(db, `
    CREATE TABLE cozinha_cancelamento_itens (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      unidade_id INTEGER NOT NULL,
      pedido_id INTEGER NOT NULL,
      pedido_item_id INTEGER NOT NULL,
      cozinha_item_id INTEGER NOT NULL,
      rodada_id INTEGER NOT NULL,
      tipo_evento TEXT NOT NULL,
      qty_millis INTEGER NOT NULL,
      operador_id INTEGER,
      operacao_id TEXT,
      evento_origem_id INTEGER,
      justificativa TEXT
    )
  `);
}

async function adicionarRetirada(db, { itemId, pedidoId, pedidoItemId, rodadaId, qtd = 1000 }) {
  await run(db, `
    INSERT INTO cozinha_retirada_itens (
      id,empresa_id,unidade_id,pedido_id,pedido_item_id,cozinha_item_id,rodada_id,
      tipo_evento,qty_millis,operador_id,operacao_id
    ) VALUES (NULL,1,1,?,?,?,?,'RETIRADA_CONFIRMADA',?,7,'operacao-test')
  `, [pedidoId, pedidoItemId, itemId, rodadaId, qtd]);
}

async function addPedidoItem(
  db,
  pedidoId,
  itemId,
  quantidade = '1.000',
  classificacao = 'EXIGE_COZINHA',
  empresaId = 1
) {
  await run(db, 'INSERT OR IGNORE INTO pedidos (id,empresa_id) VALUES (?,?)', [pedidoId, empresaId]);
  await run(
    db,
    `INSERT INTO pedidos_itens
       (id,pedido_id,empresa_id,quantidade,classificacao_operacional_snapshot)
     VALUES (?,?,?,?,?)`,
    [itemId, pedidoId, empresaId, quantidade, classificacao]
  );
}

async function adicionarRodada(db, rodadaId, retirada = 'PENDENTE', estado = 'PRONTA') {
  await run(db, `
    INSERT INTO cozinha_rodadas
      (id,empresa_id,unidade_id,estado_preparacao,retirada_estado,retirada_em,retirada_por)
    VALUES (?,?,1,?,?,NULL,?)
  `, [rodadaId, 1, estado, retirada, retirada === 'RETIRADA' ? 7 : null]);
}

async function adicionarItem(db, {
  id, pedidoId, pedidoItemId, rodadaId, tipo = 'PASTEL',
  estado = 'AGUARDANDO', qtd = 1000, cancelada = 0
}) {
  await run(db, `
    INSERT INTO cozinha_itens (
      id,empresa_id,unidade_id,pedido_id,pedido_item_id,rodada_id,tipo_item,
      estado_preparacao,qty_solicitada_millis,qty_cancelada_millis
    ) VALUES (?,?,1,?,?,?,?,?,?,?)
  `, [id, 1, pedidoId, pedidoItemId, rodadaId, tipo, estado, qtd, cancelada]);
}

async function assertLiberado(db, pedidoId) {
  const out = await validarLiberacaoPdv({ pedidoId, empresaId: 1 }, { db });
  assert.equal(out.liberado, true);
  assert.deepEqual(out.pendencias, []);
}

async function assertBloqueadoComercial(db, pedidoId) {
  await assert.rejects(
    () => validarLiberacaoPdv({ pedidoId, empresaId: 1 }, { db }),
    (err) => err.statusCode === 409 && err.codigo === 'PEDIDO_ITENS_INVALIDOS'
  );
}

describe('Liberação Pedido → PDV (PEDIDOS-02: sem trava de retirada)', () => {
  it('pedido recém-realizado, sem nenhum dado de cozinha, é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 10, 100, '1.000', 'NAO_EXIGE_COZINHA');
    await assertLiberado(db, 10);
    await close(db);
  });

  it('pedido em preparação na cozinha é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 11, 101);
    await adicionarRodada(db, 201, 'PENDENTE', 'EM_PREPARACAO');
    await adicionarItem(db, { id: 301, pedidoId: 11, pedidoItemId: 101, rodadaId: 201, estado: 'EM_PREPARACAO' });
    await assertLiberado(db, 11);
    await close(db);
  });

  it('item pronto sem retirada é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 12, 102);
    await adicionarRodada(db, 202, 'PENDENTE', 'PRONTA');
    await adicionarItem(db, { id: 302, pedidoId: 12, pedidoItemId: 102, rodadaId: 202, estado: 'PRONTO' });
    await assertLiberado(db, 12);
    await close(db);
  });

  it('pedido parcialmente retirado é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 16, 106, '2.000');
    await adicionarRodada(db, 206, 'RETIRADA', 'PRONTA');
    await adicionarRodada(db, 207, 'PENDENTE', 'PRONTA');
    await adicionarItem(db, { id: 306, pedidoId: 16, pedidoItemId: 106, rodadaId: 206, estado: 'PRONTO', qtd: 1000 });
    await adicionarItem(db, { id: 307, pedidoId: 16, pedidoItemId: 106, rodadaId: 207, estado: 'PRONTO', qtd: 1000 });
    await adicionarRetirada(db, { itemId: 306, pedidoId: 16, pedidoItemId: 106, rodadaId: 206, qtd: 1000 });
    await assertLiberado(db, 16);
    await close(db);
  });

  it('pedido totalmente retirado é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 13, 103);
    await adicionarRodada(db, 203, 'RETIRADA', 'PRONTA');
    await adicionarItem(db, { id: 303, pedidoId: 13, pedidoItemId: 103, rodadaId: 203, estado: 'PRONTO' });
    await adicionarRetirada(db, { itemId: 303, pedidoId: 13, pedidoItemId: 103, rodadaId: 203, qtd: 1000 });
    await assertLiberado(db, 13);
    await close(db);
  });

  it('bebida com entrega pendente e retirada pendente é liberada', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 17, 107);
    await adicionarRodada(db, 208, 'PENDENTE', 'PRONTA');
    await adicionarItem(db, { id: 308, pedidoId: 17, pedidoItemId: 107, rodadaId: 208, tipo: 'BEBIDA', estado: 'PRONTO', qtd: 2000 });
    await run(db, 'INSERT INTO cozinha_bebida_entregas (id,empresa_id,cozinha_item_id,qty_entregue_millis) VALUES (1,1,308,1000)');
    await assertLiberado(db, 17);
    await close(db);
  });

  it('pedido com várias rodadas, uma pendente, é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 21, 111);
    await adicionarRodada(db, 211, 'RETIRADA', 'PRONTA');
    await adicionarRodada(db, 212, 'PENDENTE', 'PRONTA');
    await adicionarItem(db, { id: 312, pedidoId: 21, pedidoItemId: 111, rodadaId: 211, estado: 'PRONTO' });
    await adicionarItem(db, { id: 313, pedidoId: 21, pedidoItemId: 111, rodadaId: 212, estado: 'PRONTO' });
    await adicionarRetirada(db, { itemId: 312, pedidoId: 21, pedidoItemId: 111, rodadaId: 211, qtd: 1000 });
    await assertLiberado(db, 21);
    await close(db);
  });

  it('itens integralmente cancelados na cozinha não alteram a liberação comercial', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 23, 113);
    await adicionarRodada(db, 215, 'PENDENTE', 'PRONTA');
    await adicionarItem(db, { id: 316, pedidoId: 23, pedidoItemId: 113, rodadaId: 215, estado: 'CANCELADO', qtd: 1000, cancelada: 1000 });
    await run(db, `
      INSERT INTO cozinha_cancelamento_itens (
        id,empresa_id,unidade_id,pedido_id,pedido_item_id,cozinha_item_id,rodada_id,
        tipo_evento,qty_millis,operador_id,operacao_id
      ) VALUES (1,1,1,23,113,316,215,'CANCELAMENTO_CONFIRMADO',1000,7,'cancel-ledger-test')
    `);
    await assertLiberado(db, 23);
    await close(db);
  });

  it('pedido sem itens comerciais bloqueia a venda', async () => {
    const db = await openDb();
    await schema(db);
    await run(db, "INSERT INTO pedidos (id,empresa_id,status) VALUES (30,1,'PEDIDO')");
    await assertBloqueadoComercial(db, 30);
    await close(db);
  });

  it('item com empresa divergente bloqueia a venda', async () => {
    const db = await openDb();
    await schema(db);
    await run(db, "INSERT INTO pedidos (id,empresa_id,status) VALUES (31,1,'PEDIDO')");
    await run(db, `INSERT INTO pedidos_itens
      (id,pedido_id,empresa_id,quantidade,classificacao_operacional_snapshot)
      VALUES (114,31,2,'1.000','EXIGE_COZINHA')`);
    await assertBloqueadoComercial(db, 31);
    await close(db);
  });

  it('item sem empresa confirmada bloqueia a venda', async () => {
    const db = await openDb();
    await schema(db);
    await run(db, "INSERT INTO pedidos (id,empresa_id,status) VALUES (32,1,'PEDIDO')");
    await run(db, `INSERT INTO pedidos_itens
      (id,pedido_id,empresa_id,quantidade,classificacao_operacional_snapshot)
      VALUES (115,32,NULL,'1.000','EXIGE_COZINHA')`);
    await assertBloqueadoComercial(db, 32);
    await close(db);
  });

  it('quantidade comercial inválida bloqueia a venda', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 33, 116, 'abc');
    await assertBloqueadoComercial(db, 33);
    await close(db);
  });

  it('pedido cancelado comercialmente permanece bloqueado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 34, 117);
    await run(db, "UPDATE pedidos SET status='CANCELADO' WHERE id=34");
    await adicionarRodada(db, 218, 'RETIRADA', 'PRONTA');
    await adicionarItem(db, { id: 318, pedidoId: 34, pedidoItemId: 117, rodadaId: 218, estado: 'PRONTO' });
    await adicionarRetirada(db, { itemId: 318, pedidoId: 34, pedidoItemId: 117, rodadaId: 218, qtd: 1000 });
    await assert.rejects(
      () => validarLiberacaoPdv({ pedidoId: 34, empresaId: 1 }, { db }),
      (err) => err.statusCode === 409 && err.codigo === 'PEDIDO_CANCELADO'
    );
    await close(db);
  });

  it('pedido de outra empresa não é encontrado', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 35, 118, '1.000', 'EXIGE_COZINHA', 2);
    await assert.rejects(
      () => validarLiberacaoPdv({ pedidoId: 35, empresaId: 1 }, { db }),
      (err) => err.statusCode === 404 && err.codigo === 'PEDIDO_NAO_ENCONTRADO'
    );
    await close(db);
  });

  it('Venda por valor funciona sem tabela, turno ou mesa da cozinha', async () => {
    const db = await openDb();
    await run(db, `CREATE TABLE pedidos (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      status TEXT DEFAULT 'PEDIDO',
      observacao TEXT
    )`);
    await run(db, `INSERT INTO pedidos (id, empresa_id, status, observacao)
      VALUES (8, 1, 'PEDIDO', 'VENDA_POR_VALOR_PASTEIS')`);

    assert.deepEqual(await validarLiberacaoPdv({ pedidoId: 8, empresaId: 1 }, { db }), {
      liberado: true,
      pendencias: [],
      origem: 'VENDA_POR_VALOR_PASTEIS'
    });
    await close(db);
  });

  it('Venda por valor cancelada permanece bloqueada pelas regras comerciais', async () => {
    const db = await openDb();
    await run(db, `CREATE TABLE pedidos (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      status TEXT DEFAULT 'PEDIDO',
      observacao TEXT
    )`);
    await run(db, `INSERT INTO pedidos (id, empresa_id, status, observacao)
      VALUES (7, 1, 'CANCELADO', 'VENDA_POR_VALOR_PASTEIS')`);

    await assert.rejects(
      () => validarLiberacaoPdv({ pedidoId: 7, empresaId: 1 }, { db }),
      (err) => err.statusCode === 409
        && err.codigo === 'PEDIDO_CANCELADO'
        && /cancelado/i.test(err.message)
    );
    await close(db);
  });

  it('Venda por valor é liberada sem retirada e não consulta pendências da cozinha', async () => {
    const db = await openDb();
    await schema(db);
    await addPedidoItem(db, 9, 99);
    await run(db, "UPDATE pedidos SET observacao = 'VENDA_POR_VALOR_PASTEIS' WHERE id = 9");
    await adicionarRodada(db, 209, 'PENDENTE', 'PRONTA');
    await adicionarItem(db, {
      id: 309,
      pedidoId: 9,
      pedidoItemId: 99,
      rodadaId: 209,
      estado: 'PRONTO'
    });

    assert.deepEqual(await validarLiberacaoPdv({ pedidoId: 9, empresaId: 1 }, { db }), {
      liberado: true,
      pendencias: [],
      origem: 'VENDA_POR_VALOR_PASTEIS'
    });
    await close(db);
  });

  it('a trava de retirada não existe mais em nenhuma camada', () => {
    const servico = fs.readFileSync(
      path.join(__dirname, '../../backend/services/cozinha/CozinhaLiberacaoPdvService.js'), 'utf8'
    );
    const pedidos = fs.readFileSync(path.join(__dirname, '../../backend/rotas/pedidos.js'), 'utf8');
    const vendas = fs.readFileSync(path.join(__dirname, '../../backend/rotas/vendas.js'), 'utf8');
    const desktop = fs.readFileSync(path.join(__dirname, '../../frontend/erp/js/pedidos.js'), 'utf8');

    assert.doesNotMatch(servico, /COZINHA_RETIRADA_PENDENTE/);
    assert.doesNotMatch(servico, /cozinha_retirada_itens|cozinha_cancelamento_itens|cozinha_bebida_entregas/);
    assert.doesNotMatch(pedidos, /COZINHA_RETIRADA_PENDENTE/);
    assert.doesNotMatch(vendas, /COZINHA_RETIRADA_PENDENTE/);
    assert.doesNotMatch(desktop, /Retirada integral/);
  });

  it('endpoints de liberação e integração com faturamento permanecem', () => {
    const pedidos = fs.readFileSync(path.join(__dirname, '../../backend/rotas/pedidos.js'), 'utf8');
    const vendas = fs.readFileSync(path.join(__dirname, '../../backend/rotas/vendas.js'), 'utf8');
    const faturamento = fs.readFileSync(path.join(__dirname, '../../backend/services/faturamento/FaturamentoService.js'), 'utf8');
    const operacaoRepo = fs.readFileSync(path.join(__dirname, '../../backend/services/faturamento/PedidoFaturamentoOperacaoRepository.js'), 'utf8');

    assert.match(pedidos, /:id\/preparar-venda-pdv/);
    assert.match(pedidos, /:id\/finalizar-venda-pdv/);
    assert.match(pedidos, /validarLiberacaoPdv/);
    assert.match(vendas, /pedido_faturamento_operacao_id/);
    assert.match(vendas, /validarLiberacaoPdv/);
    assert.match(faturamento, /validarLiberacaoPdv/);
    assert.match(operacaoRepo, /validarLiberacaoPdv/);
  });
});
