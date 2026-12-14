/**
 * Controle central de migrations versionadas (Parte B).
 * Banco :memory: — nunca toca o oficial.
 *
 *   set CDS_BLOQUEAR_BANCO_OFICIAL=1
 *   set CDS_TEST_ISOLATION=1
 *   node --test --test-concurrency=1 --test-force-exit tests/migrations/schema-migrations-runner.test.js
 */
'use strict';

const crypto = require('crypto');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

process.env.CDS_TEST_ISOLATION = '1';
process.env.CDS_BLOQUEAR_BANCO_OFICIAL = '1';

const Runner = require('../../backend/migrations/runner');

function openMem() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => (err ? reject(err) : resolve(db)));
  });
}
function close(db) {
  return new Promise((resolve) => db.close(() => resolve()));
}
function exec(db, sql) {
  return new Promise((resolve, reject) => db.exec(sql, (e) => (e ? reject(e) : resolve())));
}

function fakeMigracao(id, versao, sql, objetos) {
  return {
    id,
    versao,
    arquivo: `${id}.sql`,
    descricao: `teste ${id}`,
    objetos,
    caminho: null,
    checksum: crypto.createHash('sha256').update(sql).digest('hex'),
    sql
  };
}

const TABELA = (nome) => ({ tipo: 'tabela', nome });
const INDICE = (nome) => ({ tipo: 'indice', nome });
const COLUNA = (tabela, nome) => ({ tipo: 'coluna', tabela, nome });
const TRIGGER = (nome) => ({ tipo: 'trigger', nome });

describe('schema_migrations runner', () => {
  it('verificar é somente leitura e reporta PENDENTE sem criar schema_migrations', async () => {
    const db = await openMem();
    try {
      const mig = fakeMigracao('m1', 1, 'CREATE TABLE t1 (id INTEGER PRIMARY KEY);', [TABELA('t1')]);
      const rel = await Runner.verificarCompatibilidade(db, { manifesto: [mig] });
      assert.equal(rel.ok, false);
      assert.equal(rel.migracoes[0].status, 'PENDENTE');
      const existe = await Runner.avaliarMigracao(db, mig);
      void existe;
      const row = await new Promise((res, rej) => db.get(
        "SELECT name FROM sqlite_master WHERE name='schema_migrations'", [],
        (e, r) => (e ? rej(e) : res(r))));
      assert.equal(row, undefined);
    } finally { await close(db); }
  });

  it('aplicar cria objetos, registra checksum e versão; segunda execução é IGNORADA', async () => {
    const db = await openMem();
    try {
      const mig = fakeMigracao('m2', 2,
        'CREATE TABLE t2 (id INTEGER PRIMARY KEY); CREATE INDEX idx_t2_id ON t2(id);',
        [TABELA('t2'), INDICE('idx_t2_id')]);
      const out1 = await Runner.aplicarMigracoes(db, ['m2'], { manifesto: [mig] });
      assert.equal(out1[0].status, 'APLICADA');

      const reg = await new Promise((res, rej) => db.get(
        'SELECT * FROM schema_migrations WHERE id = ?', ['m2'],
        (e, r) => (e ? rej(e) : res(r))));
      assert.equal(reg.checksum_sha256, mig.checksum);
      assert.equal(reg.versao, 2);
      assert.equal(reg.resultado, 'APLICADA');
      assert.ok(reg.versao_sistema);

      const out2 = await Runner.aplicarMigracoes(db, ['m2'], { manifesto: [mig] });
      assert.equal(out2[0].status, 'IGNORADA');

      const rel = await Runner.verificarCompatibilidade(db, { manifesto: [mig] });
      assert.equal(rel.ok, true);
      assert.equal(rel.migracoes[0].status, 'APLICADA');
    } finally { await close(db); }
  });

  it('detecta DIVERGENTE quando o arquivo muda após aplicação', async () => {
    const db = await openMem();
    try {
      const mig = fakeMigracao('m3', 3, 'CREATE TABLE t3 (id INTEGER PRIMARY KEY);', [TABELA('t3')]);
      await Runner.aplicarMigracoes(db, ['m3'], { manifesto: [mig] });
      const adulterado = { ...mig, checksum: crypto.createHash('sha256').update('outro').digest('hex') };
      const rel = await Runner.verificarCompatibilidade(db, { manifesto: [adulterado] });
      assert.equal(rel.migracoes[0].status, 'DIVERGENTE');
      assert.equal(rel.ok, false);
      const out = await Runner.aplicarMigracoes(db, ['m3'], { manifesto: [adulterado] });
      assert.equal(out[0].status, 'RECUSADA');
    } finally { await close(db); }
  });

  it('adotarBaseline registra estrutura pré-existente sem executar DDL', async () => {
    const db = await openMem();
    try {
      const mig = fakeMigracao('m4', 4,
        'CREATE TABLE t4 (id INTEGER PRIMARY KEY); CREATE TRIGGER trg_t4 AFTER INSERT ON t4 BEGIN SELECT 1; END;',
        [TABELA('t4'), TRIGGER('trg_t4')]);
      // estrutura criada manualmente (como no banco oficial)
      await exec(db, 'CREATE TABLE t4 (id INTEGER PRIMARY KEY); CREATE TRIGGER trg_t4 AFTER INSERT ON t4 BEGIN SELECT 1; END;');

      const relAntes = await Runner.verificarCompatibilidade(db, { manifesto: [mig] });
      assert.equal(relAntes.migracoes[0].status, 'NAO_REGISTRADA');

      const out = await Runner.adotarBaseline(db, ['m4'], { manifesto: [mig] });
      assert.equal(out[0].status, 'BASELINE_ADOTADA');

      const reg = await new Promise((res, rej) => db.get(
        'SELECT resultado FROM schema_migrations WHERE id = ?', ['m4'],
        (e, r) => (e ? rej(e) : res(r))));
      assert.equal(reg.resultado, 'BASELINE_ADOTADA');

      const relDepois = await Runner.verificarCompatibilidade(db, { manifesto: [mig] });
      assert.equal(relDepois.ok, true);
      assert.equal(relDepois.migracoes[0].status, 'APLICADA');
    } finally { await close(db); }
  });

  it('baseline é recusado quando a estrutura está incompleta', async () => {
    const db = await openMem();
    try {
      const mig = fakeMigracao('m5', 5,
        'CREATE TABLE t5a (id INTEGER PRIMARY KEY); CREATE TABLE t5b (id INTEGER PRIMARY KEY);',
        [TABELA('t5a'), TABELA('t5b')]);
      await exec(db, 'CREATE TABLE t5a (id INTEGER PRIMARY KEY);');
      const rel = await Runner.verificarCompatibilidade(db, { manifesto: [mig] });
      assert.equal(rel.migracoes[0].status, 'PARCIAL');
      const out = await Runner.adotarBaseline(db, ['m5'], { manifesto: [mig] });
      assert.equal(out[0].status, 'RECUSADA');
      const out2 = await Runner.aplicarMigracoes(db, ['m5'], { manifesto: [mig] });
      assert.equal(out2[0].status, 'RECUSADA');
    } finally { await close(db); }
  });

  it('verifica colunas via PRAGMA e índices/tabelas via sqlite_master', async () => {
    const db = await openMem();
    try {
      const mig = fakeMigracao('m6', 6,
        'CREATE TABLE base (id INTEGER PRIMARY KEY, extra TEXT);',
        [TABELA('base'), COLUNA('base', 'extra'), INDICE('idx_inexistente')]);
      await exec(db, 'CREATE TABLE base (id INTEGER PRIMARY KEY, extra TEXT);');
      const rel = await Runner.verificarCompatibilidade(db, { manifesto: [mig] });
      assert.equal(rel.migracoes[0].status, 'PARCIAL');
      assert.deepEqual(rel.migracoes[0].estrutura.ausentes, ['idx_inexistente']);
    } finally { await close(db); }
  });
});

describe('persistirResolucaoDestinoCozinha — guarda RESOLVIDO', () => {
  it('não persiste RESOLVIDO sem unidade válida', async () => {
    process.env.DB_DIR = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'cds-mig-'));
    const repo = require('../../backend/services/pedido/PedidoRepository');
    const db = await openMem();
    try {
      await exec(db, `CREATE TABLE pedidos (
        id INTEGER PRIMARY KEY,
        empresa_id INTEGER,
        cozinha_canal_codigo TEXT,
        unidade_cozinha_destino_id INTEGER,
        cozinha_resolucao_status TEXT
      )`);
      await exec(db, `INSERT INTO pedidos (id, empresa_id) VALUES (1, 1)`);
      await repo.persistirResolucaoDestinoCozinha(1, 1, {
        status: 'RESOLVIDO',
        canal_codigo: 'LOJA',
        destino: null
      }, { db });
      const row = await new Promise((res, rej) => db.get(
        'SELECT cozinha_resolucao_status, unidade_cozinha_destino_id FROM pedidos WHERE id = 1',
        [], (e, r) => (e ? rej(e) : res(r))));
      assert.equal(row.cozinha_resolucao_status, 'UNIDADE_DESTINO_INVALIDA');
      assert.equal(row.unidade_cozinha_destino_id, null);
    } finally { await close(db); }
  });
});
