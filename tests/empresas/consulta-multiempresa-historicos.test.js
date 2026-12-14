'use strict';

/**
 * Seletor de empresa nos históricos (vendas e NFC-e emitidas).
 * Cobre resolverEmpresasParaConsulta (abrangência TODAS/ESPECÍFICAS,
 * empresa_id=todas|<id>|ausente) e sqlFiltroEmpresasVenda.
 * SQLite :memory:, sem banco real, sem rotas HTTP.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const { resolverEmpresasParaConsulta } = require('../../backend/services/empresas/UsuarioEmpresaService');
const { sqlFiltroEmpresasVenda } = require('../../backend/utils/vendasEmpresaHelpers');

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function cb(err) {
      if (err) reject(err); else resolve(this);
    });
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
    ativo INTEGER DEFAULT 1, matriz_padrao INTEGER DEFAULT 0
  )`);
  await run(db, `INSERT INTO empresas (id, cnpj, razao_social, nome_fantasia) VALUES
    (1, '00000000000191', 'Matriz LTDA', 'Matriz'),
    (2, '00000000000272', 'Filial Centro', 'Filial Centro'),
    (3, '00000000000353', 'Filial Norte', 'Filial Norte')`);
  await run(db, `CREATE TABLE usuarios (
    id INTEGER PRIMARY KEY, username TEXT, role TEXT DEFAULT 'operador',
    perfil TEXT DEFAULT 'USUARIO', empresa_abrangencia TEXT DEFAULT 'ESPECIFICAS',
    ativo INTEGER DEFAULT 1
  )`);
  await run(db, `INSERT INTO usuarios (id, username, perfil, empresa_abrangencia) VALUES
    (10, 'joao', 'USUARIO', 'ESPECIFICAS'),
    (11, 'maria', 'USUARIO', 'TODAS'),
    (12, 'semvinculo', 'USUARIO', 'ESPECIFICAS'),
    (13, 'admin', 'ADMIN', 'ESPECIFICAS')`);
  await run(db, `CREATE TABLE usuario_empresas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL, ativo INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(usuario_id, empresa_id)
  )`);
  await run(db, `INSERT INTO usuario_empresas (usuario_id, empresa_id, ativo) VALUES
    (10, 2, 1), (10, 3, 0)`); // joao: só empresa 2 ativa; vínculo 3 inativo
  return db;
}

function reqDe(user, empresaId, query = {}) {
  return { user, empresaId, query, db: null };
}

describe('Consulta multiempresa — históricos', { concurrency: false }, () => {

  it('empresa_id=todas retorna apenas empresas autorizadas (ESPECÍFICAS)', async () => {
    const db = await base();
    try {
      const ids = await resolverEmpresasParaConsulta(
        reqDe({ id: 10 }, 2, { empresa_id: 'todas' }), { db }
      );
      assert.deepEqual(ids.sort(), [2]); // empresa 3 tem vínculo inativo → fora
    } finally { await close(db); }
  });

  it('empresa_id=todas com abrangência TODAS retorna todas as ativas', async () => {
    const db = await base();
    try {
      const ids = await resolverEmpresasParaConsulta(
        reqDe({ id: 11 }, 1, { empresa_id: 'todas' }), { db }
      );
      assert.deepEqual(ids.sort(), [1, 2, 3]);
    } finally { await close(db); }
  });

  it('empresa_id=<id> não autorizado → 403 (matriz e vínculo inativo)', async () => {
    const db = await base();
    try {
      for (const alvo of ['1', '3']) {
        await assert.rejects(
          resolverEmpresasParaConsulta(reqDe({ id: 10 }, 2, { empresa_id: alvo }), { db }),
          (e) => e.code === 'EMPRESA_NAO_AUTORIZADA' && (e.status === 403 || e.statusCode === 403)
        );
      }
    } finally { await close(db); }
  });

  it('empresa_id=<id> com vínculo ativo retorna a empresa', async () => {
    const db = await base();
    try {
      const ids = await resolverEmpresasParaConsulta(
        reqDe({ id: 10 }, 2, { empresa_id: '2' }), { db }
      );
      assert.deepEqual(ids, [2]);
    } finally { await close(db); }
  });

  it('sem empresa_id → apenas empresa do contexto, se autorizada', async () => {
    const db = await base();
    try {
      const ids = await resolverEmpresasParaConsulta(reqDe({ id: 10 }, 2, {}), { db });
      assert.deepEqual(ids, [2]);
      const fora = await resolverEmpresasParaConsulta(reqDe({ id: 10 }, 1, {}), { db });
      assert.deepEqual(fora, []);
    } finally { await close(db); }
  });

  it('usuário sem nenhum vínculo retorna lista vazia (nunca "todas do banco")', async () => {
    const db = await base();
    try {
      const ids = await resolverEmpresasParaConsulta(
        reqDe({ id: 12 }, 1, { empresa_id: 'todas' }), { db }
      );
      assert.deepEqual(ids, []);
    } finally { await close(db); }
  });

  it('ADMIN recebe todas as empresas ativas em empresa_id=todas', async () => {
    const db = await base();
    try {
      const ids = await resolverEmpresasParaConsulta(
        reqDe({ id: 13 }, 1, { empresa_id: 'todas' }), { db }
      );
      assert.deepEqual(ids.sort(), [1, 2, 3]);
    } finally { await close(db); }
  });

  it('sqlFiltroEmpresasVenda gera IN parametrizado; vazio → 1=0', () => {
    const params = [];
    const sql = sqlFiltroEmpresasVenda('v', [1, 2, 3], params);
    assert.equal(sql, 'v.empresa_id IN (?,?,?)');
    assert.deepEqual(params, [1, 2, 3]);
    const vazio = sqlFiltroEmpresasVenda('v', [], []);
    assert.equal(vazio, '1 = 0');
    const unico = sqlFiltroEmpresasVenda('v', 2, []);
    assert.equal(unico, 'v.empresa_id IN (?)');
  });
});
