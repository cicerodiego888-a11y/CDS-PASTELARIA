'use strict';

/**
 * SPRINT 02 — caixa individual por funcionário (empresa + unidade/terminal + usuário).
 * SQLite :memory:, sem banco real, sem vendas/pagamentos.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const UsuarioEmpresaService = require('../../backend/services/empresas/UsuarioEmpresaService');
const CaixaSessaoIndividualService = require('../../backend/services/caixa/CaixaSessaoIndividualService');
const { montarSqlSessaoAberta } = require('../../backend/utils/caixaSessaoHelpers');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) { if (err) reject(err); else resolve(this); });
  });
}
function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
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
  await run(db, `CREATE TABLE empresas (
    id INTEGER PRIMARY KEY, cnpj TEXT, razao_social TEXT, nome_fantasia TEXT,
    ativo INTEGER DEFAULT 1, matriz_padrao INTEGER DEFAULT 0)`);
  await run(db, `INSERT INTO empresas (id, cnpj, razao_social, nome_fantasia) VALUES
    (1,'00000000000191','Matriz','Matriz'),(2,'00000000000272','Filial Centro','Filial'),(3,'00000000000353','Filial Norte','Norte')`);
  await run(db, `CREATE TABLE usuarios (
    id INTEGER PRIMARY KEY, username TEXT, role TEXT DEFAULT 'operador',
    perfil TEXT DEFAULT 'USUARIO', empresa_abrangencia TEXT DEFAULT 'ESPECIFICAS',
    ativo INTEGER DEFAULT 1)`);
  // João TODAS; Maria ESPECÍFICAS só empresa 2; SemPerm ESPECÍFICAS empresa 1 sem abrir_caixa.
  await run(db, `INSERT INTO usuarios (id, username, perfil, empresa_abrangencia) VALUES
    (10,'joao','USUARIO','TODAS'),(20,'maria','USUARIO','ESPECIFICAS'),(30,'semperm','USUARIO','ESPECIFICAS')`);
  await run(db, `CREATE TABLE usuario_empresas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL, ativo INTEGER NOT NULL DEFAULT 1,
    UNIQUE(usuario_id, empresa_id))`);
  await run(db, `INSERT INTO usuario_empresas (usuario_id, empresa_id, ativo) VALUES
    (20,2,1),(30,1,1)`);
  await run(db, `CREATE TABLE usuario_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    permissao TEXT NOT NULL, permitido INTEGER NOT NULL DEFAULT 1,
    UNIQUE(usuario_id, permissao))`);
  // Maria e João podem abrir caixa (global); semperm NÃO.
  await run(db, `INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES
    (10,'abrir_caixa',1),(20,'abrir_caixa',1),(30,'abrir_caixa',0)`);
  await run(db, `CREATE TABLE usuario_empresa_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL, permissao TEXT NOT NULL, permitido INTEGER NOT NULL DEFAULT 1,
    UNIQUE(usuario_id, empresa_id, permissao))`);
  await run(db, `CREATE TABLE caixa_sessoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, caixa_id INTEGER, caixa_turno_id INTEGER,
    terminal_id INTEGER, operador_id INTEGER, empresa_id INTEGER,
    valor_abertura REAL DEFAULT 0, valor_fechamento REAL DEFAULT 0,
    aberto_em DATETIME, fechado_em DATETIME,
    status TEXT DEFAULT 'aberto', observacoes TEXT)`);
  return db;
}

async function abrirSessao(db, { empresaId, usuarioId, terminalId, status = 'aberto' }) {
  await run(db, `INSERT INTO caixa_sessoes
    (caixa_turno_id, terminal_id, operador_id, empresa_id, valor_abertura, status, aberto_em)
    VALUES (NULL, ?, ?, ?, 100, ?, DATETIME('now','localtime'))`,
    [terminalId, usuarioId, empresaId, status]);
}

describe('Sprint 02 — caixa individual multiempresa', { concurrency: false }, () => {

  it('mesmo funcionário tem sessões independentes em 3 empresas', async () => {
    const db = await base();
    try {
      await abrirSessao(db, { empresaId: 1, usuarioId: 10, terminalId: 1 });
      await abrirSessao(db, { empresaId: 2, usuarioId: 10, terminalId: 1 });
      await abrirSessao(db, { empresaId: 3, usuarioId: 10, terminalId: 1 });
      for (const emp of [1, 2, 3]) {
        const ctx = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
          db, usuario: { id: 10, role: 'operador', perfil: 'USUARIO' }, empresaId: emp, terminalId: 1
        });
        assert.equal(ctx.status, 'ABERTO');
        assert.equal(Number(ctx.sessao.empresa_id), emp);
        assert.equal(Number(ctx.sessao.operador_id), 10);
      }
      // nenhuma sessão vazou entre empresas
      const ctxE1 = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: { id: 10, role: 'operador', perfil: 'USUARIO' }, empresaId: 1, terminalId: 1
      });
      const todas = await all(db, `SELECT * FROM caixa_sessoes WHERE status='aberto'`);
      assert.equal(todas.length, 3);
      assert.notEqual(ctxE1.sessao.id, undefined);
    } finally { await close(db); }
  });

  it('recupera caixa aberto do próprio funcionário e pede abertura quando fechado', async () => {
    const db = await base();
    try {
      const u = { id: 10, role: 'operador', perfil: 'USUARIO' };
      // empresa 2 sem sessão → REQUER_ABERTURA (João TODAS + abrir_caixa global)
      const sem = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: u, empresaId: 2, terminalId: 1
      });
      assert.equal(sem.status, 'REQUER_ABERTURA');
      assert.equal(sem.pode_abrir, true);
      await abrirSessao(db, { empresaId: 2, usuarioId: 10, terminalId: 1 });
      const com = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: u, empresaId: 2, terminalId: 1
      });
      assert.equal(com.status, 'ABERTO');
      // sessão fechada não é recuperada
      await run(db, `UPDATE caixa_sessoes SET status='fechado' WHERE empresa_id=2`);
      const fechado = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: u, empresaId: 2, terminalId: 1
      });
      assert.equal(fechado.status, 'REQUER_ABERTURA');
    } finally { await close(db); }
  });

  it('operador sem permissão de abertura recebe SEM_PERMISSAO_ABERTURA', async () => {
    const db = await base();
    try {
      const ctx = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: { id: 30, role: 'operador', perfil: 'USUARIO' }, empresaId: 1, terminalId: 1
      });
      assert.equal(ctx.status, 'SEM_PERMISSAO_ABERTURA');
      assert.equal(ctx.pode_abrir, false);
    } finally { await close(db); }
  });

  it('caixa de outro funcionário nunca é retornado (isolamento por operador)', async () => {
    const db = await base();
    try {
      await abrirSessao(db, { empresaId: 2, usuarioId: 20, terminalId: 1 }); // Maria
      // João (TODAS) na mesma empresa+terminal: não pode ver sessão da Maria
      const ctxJoao = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: { id: 10, role: 'operador', perfil: 'USUARIO' }, empresaId: 2, terminalId: 1
      });
      assert.notEqual(ctxJoao.status, 'ABERTO');
      assert.equal(ctxJoao.sessao, null);
      // posse explícita
      const sessao = await CaixaSessaoIndividualService.consultarSessaoFuncionario({
        db, empresaId: 2, usuarioId: 10, terminalId: 1
      });
      assert.equal(sessao, null);
      assert.equal(CaixaSessaoIndividualService.sessaoPertenceAoFuncionario(
        { operador_id: 20 }, 10), false);
      assert.equal(CaixaSessaoIndividualService.sessaoPertenceAoFuncionario(
        { operador_id: 20 }, 20), true);
    } finally { await close(db); }
  });

  it('empresa fora da abrangência é bloqueada antes de consultar caixa', async () => {
    const db = await base();
    try {
      // Maria ESPECÍFICAS só empresa 2; sessão existe na empresa 1 de outro user
      await abrirSessao(db, { empresaId: 1, usuarioId: 10, terminalId: 1 });
      await assert.rejects(
        CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
          db, usuario: { id: 20, role: 'operador', perfil: 'USUARIO' }, empresaId: 1, terminalId: 1
        }),
        (e) => e.code === 'EMPRESA_NAO_AUTORIZADA' || e.statusCode === 403
      );
    } finally { await close(db); }
  });

  it('unidade diferente não reaproveita sessão (terminal é a unidade)', async () => {
    const db = await base();
    try {
      await abrirSessao(db, { empresaId: 1, usuarioId: 10, terminalId: 1 });
      const ctx = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: { id: 10, role: 'operador', perfil: 'USUARIO' }, empresaId: 1, terminalId: 2
      });
      assert.equal(ctx.status, 'REQUER_ABERTURA', 'outra unidade não herda a sessão');
      assert.equal(ctx.unidade_id, 2);
    } finally { await close(db); }
  });

  it('SQL de sessão aberta filtra operador quando informado (sem operador = legado)', () => {
    const comOp = montarSqlSessaoAberta({ empresaId: 1, terminalId: 1, operadorId: 10 });
    assert.match(comOp.sql, /operador_id = \?/);
    assert.deepEqual(comOp.params, [1, 1, 10]);
    const semOp = montarSqlSessaoAberta({ empresaId: 1, terminalId: 1 });
    assert.doesNotMatch(semOp.sql, /operador_id/);
    assert.deepEqual(semOp.params, [1, 1]);
  });

  it('retorno à empresa anterior recupera a sessão ainda aberta', async () => {
    const db = await base();
    try {
      const u = { id: 10, role: 'operador', perfil: 'USUARIO' };
      await abrirSessao(db, { empresaId: 1, usuarioId: 10, terminalId: 1 });
      await abrirSessao(db, { empresaId: 2, usuarioId: 10, terminalId: 1 });
      // "troca" para empresa 2 e volta para 1 — sessão da empresa 1 continua aberta
      const ctx = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: u, empresaId: 1, terminalId: 1
      });
      assert.equal(ctx.status, 'ABERTO');
      assert.equal(Number(ctx.sessao.empresa_id), 1);
      // troca de empresa não fecha a sessão anterior
      const abertas = await all(db, `SELECT COUNT(*) AS n FROM caixa_sessoes WHERE status='aberto'`);
      assert.equal(abertas[0].n, 2);
    } finally { await close(db); }
  });

  it('admin operacional acessa contexto de qualquer empresa autorizada', async () => {
    const db = await base();
    try {
      await run(db, `INSERT INTO usuarios (id, username, perfil) VALUES (99,'admin','ADMIN')`);
      const ctx = await CaixaSessaoIndividualService.resolverContextoCaixaFuncionario({
        db, usuario: { id: 99, role: 'operador', perfil: 'ADMIN' }, empresaId: 3, terminalId: 1
      });
      assert.equal(ctx.status, 'REQUER_ABERTURA'); // admin passa na autorização
    } finally { await close(db); }
  });
});
