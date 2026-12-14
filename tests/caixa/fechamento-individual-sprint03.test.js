'use strict';

/**
 * SPRINT 03 — fechamento individual e conferência de caixa.
 * SQLite :memory:, sem banco real, sem fechamento real.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const F = require('../../backend/services/caixa/CaixaFechamentoIndividualService');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) { if (err) reject(err); else resolve(this); });
  });
}
function open() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (err) => (err ? reject(err) : resolve(db)));
  });
}
function close(db) { return new Promise((r) => db.close(() => r())); }

async function base() {
  const db = await open();
  await run(db, `CREATE TABLE usuario_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    permissao TEXT NOT NULL, permitido INTEGER NOT NULL DEFAULT 1,
    UNIQUE(usuario_id, permissao))`);
  await run(db, `CREATE TABLE usuario_empresa_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL, permissao TEXT NOT NULL, permitido INTEGER NOT NULL DEFAULT 1,
    UNIQUE(usuario_id, empresa_id, permissao))`);
  await run(db, `CREATE TABLE usuarios (
    id INTEGER PRIMARY KEY, username TEXT, role TEXT DEFAULT 'operador',
    perfil TEXT DEFAULT 'USUARIO', empresa_abrangencia TEXT DEFAULT 'ESPECIFICAS',
    ativo INTEGER DEFAULT 1)`);
  await run(db, `INSERT INTO usuarios (id, username, perfil, empresa_abrangencia) VALUES
    (10,'joao','USUARIO','ESPECIFICAS'),(20,'maria','USUARIO','ESPECIFICAS'),
    (30,'gerente','USUARIO','ESPECIFICAS'),(40,'super','SUPER_ADMIN','ESPECIFICAS'),(50,'admin','ADMIN','ESPECIFICAS'),
    (60,'semperm','USUARIO','ESPECIFICAS')`);
  await run(db, `CREATE TABLE empresas (id INTEGER PRIMARY KEY, ativo INTEGER DEFAULT 1)`);
  await run(db, `INSERT INTO empresas (id) VALUES (1),(2)`);
  await run(db, `CREATE TABLE usuario_empresas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL, ativo INTEGER NOT NULL DEFAULT 1,
    UNIQUE(usuario_id, empresa_id))`);
  await run(db, `INSERT INTO usuario_empresas (usuario_id, empresa_id, ativo) VALUES
    (10,1,1),(20,1,1),(30,1,1),(40,1,1),(50,1,1),(60,1,1)`);
  // permissões: joao/maria fecham o próprio; gerente tem fechar_terceiros+excepcional na emp 1;
  // super/admin NÃO têm permissões financeiras explícitas.
  await run(db, `INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES
    (10,'fechar_caixa',1),(20,'fechar_caixa',1),(30,'fechar_caixa',1),(50,'fechar_caixa',1)`);
  await run(db, `INSERT INTO usuario_empresa_permissoes (usuario_id, empresa_id, permissao, permitido) VALUES
    (30,1,'fechar_caixa_terceiros',1),(30,1,'fechar_caixa_excepcional',1),(30,1,'consultar_caixa_terceiros',1)`);
  await run(db, `CREATE TABLE caixa_fechamentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, sessao_id INTEGER, caixa_id INTEGER,
    operador_id INTEGER, terminal_id INTEGER, data_fechamento DATETIME,
    valor_inicial REAL, vendas_dinheiro REAL, vendas_pix REAL, vendas_debito REAL,
    vendas_credito REAL, vendas_prazo REAL, vendas_tef REAL, vendas_outros REAL,
    total_sangrias REAL, total_suprimentos REAL, total_vendido REAL,
    total_esperado REAL, total_informado REAL, diferenca REAL, observacao TEXT,
    resumo_json TEXT)`);
  return db;
}

const sessaoJoao = { id: 100, operador_id: 10, empresa_id: 1, terminal_id: 1 };
const sessaoMaria = { id: 101, operador_id: 20, empresa_id: 1, terminal_id: 1 };
const U = (id, perfil = 'USUARIO') => ({ id, role: 'operador', perfil });

describe('Sprint 03 — fechamento individual', { concurrency: false }, () => {

  it('funcionário fecha o próprio caixa (permissão fechar_caixa)', async () => {
    const db = await base();
    try {
      const r = await F.autorizarFechamentoCaixa({
        usuario: U(10), sessao: sessaoJoao, empresaId: 1, db
      });
      assert.equal(r.proprio, true);
      assert.equal(r.terceiro, false);
    } finally { await close(db); }
  });

  it('funcionário sem permissão fechar_caixa é negado no próprio caixa', async () => {
    const db = await base();
    try {
      await assert.rejects(
        F.autorizarFechamentoCaixa({ usuario: U(60), sessao: { ...sessaoJoao, operador_id: 60 }, empresaId: 1, db }),
        (e) => e.code === 'FECHAR_CAIXA_NEGADO' && e.statusCode === 403
      );
    } finally { await close(db); }
  });

  it('funcionário NÃO fecha caixa de outro operador sem permissão específica', async () => {
    const db = await base();
    try {
      // João tenta fechar sessão da Maria
      await assert.rejects(
        F.autorizarFechamentoCaixa({ usuario: U(10), sessao: sessaoMaria, empresaId: 1, db }),
        (e) => e.code === 'FECHAR_CAIXA_TERCEIRO_NEGADO' && e.statusCode === 403
      );
    } finally { await close(db); }
  });

  it('gerente COM permissão específica fecha caixa de terceiro', async () => {
    const db = await base();
    try {
      const r = await F.autorizarFechamentoCaixa({
        usuario: U(30), sessao: sessaoJoao, empresaId: 1, db
      });
      assert.equal(r.terceiro, true);
      assert.equal(r.proprio, false);
    } finally { await close(db); }
  });

  it('SUPER_ADMIN e ADMIN sem permissão explícita NÃO fecham caixa de terceiro', async () => {
    const db = await base();
    try {
      for (const [id, perfil] of [[40, 'SUPER_ADMIN'], [50, 'ADMIN']]) {
        await assert.rejects(
          F.autorizarFechamentoCaixa({ usuario: U(id, perfil), sessao: sessaoJoao, empresaId: 1, db }),
          (e) => e.code === 'FECHAR_CAIXA_TERCEIRO_NEGADO',
          `perfil ${perfil} não pode fechar caixa alheio sem permissão`
        );
      }
    } finally { await close(db); }
  });

  it('permissão de terceiros é por empresa: vale na 1, não na 2', async () => {
    const db = await base();
    try {
      // gerente tem permissão só na empresa 1
      await assert.rejects(
        F.autorizarFechamentoCaixa({
          usuario: U(30), sessao: { ...sessaoJoao, empresa_id: 2 }, empresaId: 2, db
        }),
        (e) => e.code === 'FECHAR_CAIXA_TERCEIRO_NEGADO'
      );
    } finally { await close(db); }
  });

  it('consulta de caixa de terceiro exige permissão própria', async () => {
    const db = await base();
    try {
      await F.autorizarConsultaCaixaTerceiros({ usuario: U(30), empresaId: 1, db }); // ok
      await assert.rejects(
        F.autorizarConsultaCaixaTerceiros({ usuario: U(10), empresaId: 1, db }),
        (e) => e.code === 'CONSULTA_CAIXA_TERCEIRO_NEGADA'
      );
      await assert.rejects(
        F.autorizarConsultaCaixaTerceiros({ usuario: U(50, 'ADMIN'), empresaId: 1, db }),
        (e) => e.code === 'CONSULTA_CAIXA_TERCEIRO_NEGADA'
      );
    } finally { await close(db); }
  });

  it('diferença zero não exige justificativa; ± diferença exige', () => {
    assert.equal(F.exigirJustificativaDivergencia(0, '', {}), '');
    assert.equal(F.exigirJustificativaDivergencia(0.001, '', {}), ''); // tolerância
    assert.equal(F.exigirJustificativaDivergencia(-12.5, 'falta de troco', {}), 'falta de troco');
    assert.throws(
      () => F.exigirJustificativaDivergencia(10, '', {}),
      (e) => e.code === 'JUSTIFICATIVA_DIVERGENCIA_OBRIGATORIA'
    );
    assert.throws(
      () => F.exigirJustificativaDivergencia(-3.33, '   ', {}),
      (e) => e.code === 'JUSTIFICATIVA_DIVERGENCIA_OBRIGATORIA'
    );
  });

  it('fechamento excepcional exige permissão específica + justificativa', async () => {
    const db = await base();
    try {
      // gerente tem excepcional na empresa 1
      const r = await F.autorizarFechamentoCaixa({
        usuario: U(30), sessao: sessaoJoao, empresaId: 1, db, excepcional: true
      });
      assert.equal(r.excepcional, true);
      // joao (dono) NÃO tem permissão excepcional
      await assert.rejects(
        F.autorizarFechamentoCaixa({
          usuario: U(10), sessao: sessaoJoao, empresaId: 1, db, excepcional: true
        }),
        (e) => e.code === 'FECHAMENTO_EXCEPCIONAL_NEGADO'
      );
      // justificativa obrigatória para excepcional
      assert.throws(
        () => F.exigirJustificativaDivergencia(0, '', { excepcional: true }),
        (e) => e.code === 'JUSTIFICATIVA_EXCEPCIONAL_OBRIGATORIA'
      );
      assert.equal(F.exigirJustificativaDivergencia(0, 'caixa adulterado', { excepcional: true }), 'caixa adulterado');
    } finally { await close(db); }
  });

  it('idempotência: fechamento já registrado é detectado', async () => {
    const db = await base();
    try {
      assert.equal(await F.fechamentoJaRealizado(db, 999), false);
      await run(db, `INSERT INTO caixa_fechamentos (sessao_id, caixa_id, operador_id, data_fechamento, total_esperado, total_informado, diferenca)
        VALUES (100, 5, 10, DATETIME('now'), 100, 100, 0)`);
      assert.equal(await F.fechamentoJaRealizado(db, 100), true);
      // histórico preservado: registro original intacto
      const rows = await new Promise((res, rej) => db.all(
        `SELECT * FROM caixa_fechamentos WHERE sessao_id = 100`, [],
        (e, r) => (e ? rej(e) : res(r))));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].operador_id, 10);
      assert.equal(rows[0].total_esperado, 100);
    } finally { await close(db); }
  });

  it('permissão explícita negada (permitido=0) sobrepõe e bloqueia', async () => {
    const db = await base();
    try {
      await run(db, `UPDATE usuario_empresa_permissoes SET permitido = 0
        WHERE usuario_id = 30 AND empresa_id = 1 AND permissao = 'fechar_caixa_terceiros'`);
      await assert.rejects(
        F.autorizarFechamentoCaixa({ usuario: U(30), sessao: sessaoJoao, empresaId: 1, db }),
        (e) => e.code === 'FECHAR_CAIXA_TERCEIRO_NEGADO'
      );
    } finally { await close(db); }
  });
});
