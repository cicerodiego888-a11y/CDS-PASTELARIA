'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cds-sprint4-liberacao-'));
process.env.DB_DIR = dbDir;
process.env.CDS_TEST_ISOLATION = '1';
process.env.CDS_BLOQUEAR_BANCO_OFICIAL = '1';
process.env.CDS_FORCAR_LOCAL = '1';
delete process.env.CDS_ALLOW_OFFICIAL_DB;

const { validarLiberacaoPdv } = require('../../backend/services/cozinha/CozinhaLiberacaoPdvService');
const { executarMigracaoSprint1 } = require('../../backend/migrations/sprint1-pedidos-itens-empresa');
const { executarMigracaoSprint2 } = require('../../backend/migrations/sprint2-cozinha-ledgers');

function openDb() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => {
      if (err) return reject(err);
      db.run('PRAGMA foreign_keys = ON', (fkErr) => {
        if (fkErr) reject(fkErr);
        else resolve(db);
      });
    });
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}

function get(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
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
  await run(db, 'CREATE TABLE empresas (id INTEGER PRIMARY KEY)');
  await run(db, 'INSERT INTO empresas(id) VALUES (1)');
  await run(db, `CREATE TABLE produtos (
    id INTEGER PRIMARY KEY, nome TEXT, tipo_operacional TEXT,
    comercializavel INTEGER, utiliza_ficha_tecnica INTEGER, categoria_id INTEGER
  )`);
  await run(db, 'INSERT INTO produtos(id,nome) VALUES (30,\'Pastel\')');
  await run(db, 'INSERT INTO produtos(id,nome) VALUES (31,\'Bebida ou outro\')');
  await run(db, 'CREATE TABLE categorias (id INTEGER PRIMARY KEY, nome TEXT)');
  await run(db, 'CREATE TABLE usuarios (id INTEGER PRIMARY KEY, username TEXT, role TEXT, perfil TEXT, ativo INTEGER DEFAULT 1)');
  await run(db, 'INSERT INTO usuarios(id,username,role,perfil,ativo) VALUES (7,\'garcom\',\'admin\',\'ADMIN\',1)');
  await run(db, `
    CREATE TABLE pedidos (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER,
      codigo TEXT,
      status TEXT DEFAULT 'PEDIDO'
    )
  `);
  await run(db, `
    CREATE TABLE pedidos_itens (
      id INTEGER PRIMARY KEY,
      pedido_id INTEGER NOT NULL,
      produto_id INTEGER,
      quantidade REAL NOT NULL,
      subtotal REAL,
      classificacao_operacional_snapshot TEXT,
      FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
    )
  `);
  await run(db, 'CREATE TABLE cozinha_unidades (id INTEGER PRIMARY KEY, empresa_id INTEGER NOT NULL, codigo TEXT, UNIQUE(id,empresa_id))');
  await run(db, 'CREATE TABLE cozinha_rodadas (id INTEGER PRIMARY KEY, empresa_id INTEGER NOT NULL, unidade_id INTEGER NOT NULL, estado_preparacao TEXT, retirada_estado TEXT, UNIQUE(id,empresa_id))');
  await run(db, 'CREATE TABLE cozinha_comandas (id INTEGER PRIMARY KEY, empresa_id INTEGER NOT NULL)');
  await run(db, `
    CREATE TABLE cozinha_itens (
      id INTEGER PRIMARY KEY,
      empresa_id INTEGER NOT NULL,
      unidade_id INTEGER NOT NULL,
      rodada_id INTEGER NOT NULL,
      comanda_id INTEGER,
      pedido_id INTEGER NOT NULL,
      pedido_item_id INTEGER NOT NULL,
      tipo_item TEXT,
      estado_preparacao TEXT,
      qty_solicitada_millis INTEGER,
      qty_cancelada_millis INTEGER DEFAULT 0,
      UNIQUE(id,empresa_id)
    )
  `);
  await run(db, `
    CREATE TABLE cozinha_idempotencia (
      id INTEGER PRIMARY KEY,
      idempotency_key TEXT NOT NULL,
      tipo_operacao TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      contexto TEXT,
      situacao TEXT NOT NULL,
      resultado_json TEXT
    )
  `);
  await run(db, 'CREATE UNIQUE INDEX ux_cozinha_idempotencia_key ON cozinha_idempotencia(idempotency_key)');
  await run(db, 'CREATE TABLE cozinha_bebida_entregas (id INTEGER PRIMARY KEY, empresa_id INTEGER NOT NULL, cozinha_item_id INTEGER NOT NULL, rodada_id INTEGER NOT NULL, qty_entregue_millis INTEGER NOT NULL)');
  await run(db, 'CREATE UNIQUE INDEX ux_cozinha_rodadas_id_unidade_empresa ON cozinha_rodadas(id,unidade_id,empresa_id)');
  await run(db, 'CREATE UNIQUE INDEX ux_cozinha_itens_vinculo_retirada ON cozinha_itens(id,empresa_id,unidade_id,rodada_id,pedido_id,pedido_item_id)');
}

async function seed(db, tipo = 'PASTEL') {
  await run(db, 'INSERT INTO pedidos(id,empresa_id,codigo) VALUES (10,1,\'P10\')');
  await run(db, 'INSERT INTO pedidos_itens(id,pedido_id,produto_id,quantidade,subtotal) VALUES (20,10,30,2,20)');
  await run(db, 'INSERT INTO cozinha_unidades(id,empresa_id,codigo) VALUES (40,1,\'COZ\')');
  await run(db, 'INSERT INTO cozinha_rodadas(id,empresa_id,unidade_id,estado_preparacao,retirada_estado) VALUES (50,1,40,\'PRONTA\',\'PENDENTE\')');
  await run(db, 'INSERT INTO cozinha_comandas(id,empresa_id) VALUES (60,1)');
  await run(db, `
    INSERT INTO cozinha_itens(
      id,empresa_id,unidade_id,rodada_id,comanda_id,pedido_id,pedido_item_id,
      tipo_item,estado_preparacao,qty_solicitada_millis,qty_cancelada_millis
    ) VALUES (70,1,40,50,60,10,20,?, 'PRONTO',2000,0)
  `, [tipo]);

  await executarMigracaoSprint1(db, { isolamentoExplicito: true });
  await executarMigracaoSprint2(db, { isolamentoExplicito: true });
}

async function retirar(db, qty = 2000) {
  await run(db, `
    INSERT INTO cozinha_retirada_itens(
      empresa_id,unidade_id,pedido_id,pedido_item_id,cozinha_item_id,rodada_id,
      tipo_evento,qty_millis,operador_id,operacao_id,registrado_em
    ) VALUES (1,40,10,20,70,50,'RETIRADA_CONFIRMADA',?,7,'ret',strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  `, [qty]);
}

async function cancelar(db, qty = 500) {
  await run(db, `
    INSERT INTO cozinha_cancelamento_itens(
      empresa_id,unidade_id,pedido_id,pedido_item_id,cozinha_item_id,rodada_id,
      tipo_evento,qty_millis,operador_id,operacao_id,justificativa,registrado_em
    ) VALUES (1,40,10,20,70,50,'CANCELAMENTO_CONFIRMADO',?,7,'cancel', 'Cancelado','2026-01-01T00:00:00.000Z')
  `, [qty]);
}

/**
 * PEDIDOS-02 — a liberação para venda no PDV não depende mais do estágio de
 * preparação, da retirada pelo garçom, dos ledgers da cozinha ou de eventos
 * de retirada. Permanecem somente as validações comerciais.
 */
describe('PEDIDOS-02 — liberação PDV independente da cozinha', () => {
  it('pedido sem dados de cozinha é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await run(db, 'INSERT INTO pedidos(id,empresa_id,codigo,status) VALUES (11,1,\'P11\',\'PEDIDO\')');
    await run(db, 'INSERT INTO pedidos_itens(id,pedido_id,produto_id,quantidade) VALUES (21,11,30,1)');
    const out = await validarLiberacaoPdv({ pedidoId: 11, empresaId: 1 }, { db });
    assert.equal(out.liberado, true);
    assert.deepEqual(out.pendencias, []);
    await close(db);
  });

  it('item em preparação sem retirada é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db);
    await run(db, "UPDATE cozinha_itens SET estado_preparacao='EM_PREPARACAO' WHERE id=70");
    await run(db, "UPDATE cozinha_rodadas SET estado_preparacao='EM_PREPARACAO' WHERE id=50");
    const out = await validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db });
    assert.equal(out.liberado, true);
    await close(db);
  });

  it('item pronto sem retirada é liberado', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db);
    const out = await validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db });
    assert.equal(out.liberado, true);
    await close(db);
  });

  it('retirada parcial no ledger é liberada', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db);
    await retirar(db, 1000);
    const out = await validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db });
    assert.equal(out.liberado, true);
    await close(db);
  });

  it('retirada integral no ledger é liberada', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db);
    await retirar(db, 2000);
    const out = await validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db });
    assert.equal(out.liberado, true);
    await close(db);
  });

  it('bebida com entrega pendente é liberada', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db, 'BEBIDA');
    await run(db, 'INSERT INTO cozinha_bebida_entregas(empresa_id,cozinha_item_id,rodada_id,qty_entregue_millis) VALUES (1,70,50,1000)');
    const out = await validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db });
    assert.equal(out.liberado, true);
    await close(db);
  });

  it('cancelamento de cozinha não altera a liberação comercial', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db);
    await cancelar(db, 2000);
    const out = await validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db });
    assert.equal(out.liberado, true);
    await close(db);
  });

  it('pedido comercial cancelado permanece bloqueado', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db);
    await retirar(db, 2000);
    await run(db, "UPDATE pedidos SET status='CANCELADO' WHERE id=10");
    await assert.rejects(
      () => validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db }),
      (err) => err.statusCode === 409 && err.codigo === 'PEDIDO_CANCELADO'
    );
    await close(db);
  });

  it('pedido sem itens comerciais bloqueia', async () => {
    const db = await openDb();
    await schema(db);
    await seed(db);
    await run(db, 'DELETE FROM pedidos_itens WHERE pedido_id=10');
    await assert.rejects(
      () => validarLiberacaoPdv({ pedidoId: 10, empresaId: 1 }, { db }),
      (err) => err.statusCode === 409 && err.codigo === 'PEDIDO_ITENS_INVALIDOS'
    );
    await close(db);
  });

  it('leitura estática confirma os quatro endpoints e resolução por operação', () => {
    const pedidos = fs.readFileSync(path.join(__dirname, '../../backend/rotas/pedidos.js'), 'utf8');
    const vendas = fs.readFileSync(path.join(__dirname, '../../backend/rotas/vendas.js'), 'utf8');
    const faturamento = fs.readFileSync(path.join(__dirname, '../../backend/services/faturamento/FaturamentoService.js'), 'utf8');
    assert.match(pedidos, /:id\/preparar-venda-pdv/);
    assert.match(pedidos, /:id\/finalizar-venda-pdv/);
    assert.match(pedidos, /validarLiberacaoPdv/);
    assert.match(vendas, /pedido_faturamento_operacao_id/);
    assert.match(vendas, /validarLiberacaoPdv/);
    assert.match(faturamento, /validarLiberacaoPdv/);
  });

  it('inicializador oficial integra sequencialmente as migrations dos ledgers', () => {
    const database = fs.readFileSync(path.join(__dirname, '../../backend/database.js'), 'utf8');
    assert.match(database, /executarMigracaoSprint1/);
    assert.match(database, /executarMigracaoSprint2/);
    assert.ok(
      database.indexOf('executarMigracaoSprint1') < database.indexOf('executarMigracaoSprint2'),
      'Sprint 1 deve preceder Sprint 2 na inicialização'
    );
  });

  it('migrations Sprint 1 e 2 executam sequencialmente em banco limpo', async () => {
    const db = await openDb();
    await schema(db);
    await run(db, 'INSERT INTO pedidos(id,empresa_id,codigo) VALUES (10,1,\'P10\')');
    await run(db, 'INSERT INTO pedidos_itens(id,pedido_id,produto_id,quantidade,subtotal) VALUES (20,10,30,2,20)');
    await executarMigracaoSprint1(db, { isolamentoExplicito: true });
    await executarMigracaoSprint2(db, { isolamentoExplicito: true });
    await executarMigracaoSprint1(db, { isolamentoExplicito: true });
    await executarMigracaoSprint2(db, { isolamentoExplicito: true });
    assert.equal(Number((await get(db, 'SELECT COUNT(*) AS n FROM pedidos_itens')).n), 1);
    assert.deepEqual(await all(db, 'PRAGMA foreign_key_check'), []);
    await close(db);
  });
});
