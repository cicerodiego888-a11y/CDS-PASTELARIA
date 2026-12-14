'use strict';

/**
 * SPRINT 01 — abrangência de empresas (TODAS/ESPECÍFICAS) e permissões
 * operacionais por empresa. SQLite :memory:, sem banco real.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const sqlite3 = require('sqlite3').verbose();

const UsuarioEmpresaService = require('../../backend/services/empresas/UsuarioEmpresaService');
const { DEFINICOES_EFETIVAS } = require('../../backend/services/usuarios/catalogoPermissoesUsuarios');

function estadosPermissoes(overrides = {}) {
  return DEFINICOES_EFETIVAS.map(({ id }) => ({
    permissao: id,
    estado: overrides[id] || 'HERDAR'
  }));
}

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

function close(db) {
  return new Promise((resolve) => db.close(() => resolve()));
}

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
    (10, 2, 1)`);
  await run(db, `CREATE TABLE usuario_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    permissao TEXT NOT NULL, permitido INTEGER DEFAULT 1,
    UNIQUE(usuario_id, permissao)
  )`);
  await run(db, `INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES
    (10, 'pdv', 1), (10, 'caixa', 1)`);
  await run(db, `CREATE TABLE usuario_empresa_permissoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario_id INTEGER NOT NULL,
    empresa_id INTEGER NOT NULL, permissao TEXT NOT NULL, permitido INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(usuario_id, empresa_id, permissao)
  )`);
  return db;
}

describe('SPRINT 01 — abrangência e permissões por empresa', () => {
  it('ESPECÍFICAS: operador só acessa os vínculos ativos', async () => {
    const db = await base();
    try {
      const permitidas = await UsuarioEmpresaService.listarEmpresasPermitidas(10, { db });
      assert.deepEqual(permitidas.map((e) => Number(e.id)), [2]);
      assert.equal(await UsuarioEmpresaService.usuarioPodeAcessarEmpresa(10, 2, { db }), true);
      assert.equal(await UsuarioEmpresaService.usuarioPodeAcessarEmpresa(10, 1, { db }), false);
      assert.equal(await UsuarioEmpresaService.usuarioPodeAcessarEmpresa(10, 3, { db }), false);
    } finally { await close(db); }
  });

  it('TODAS: operador acessa todas as empresas ativas, inclusive futuras, sem vínculo', async () => {
    const db = await base();
    try {
      // Maria (11) não tem nenhum vínculo — TODAS deve cobrir todas as ativas.
      const permitidas = await UsuarioEmpresaService.listarEmpresasPermitidas(11, { db });
      assert.deepEqual(permitidas.map((e) => Number(e.id)).sort(), [1, 2, 3]);
      assert.equal(await UsuarioEmpresaService.usuarioPodeAcessarEmpresa(11, 1, { db }), true);
      assert.equal(await UsuarioEmpresaService.usuarioPodeAcessarEmpresa(11, 3, { db }), true);

      // Empresa futura adicionada depois passa a ser acessível automaticamente.
      await run(db, `INSERT INTO empresas (id, cnpj, razao_social, nome_fantasia) VALUES (4, '00000000000434', 'Filial Sul', 'Filial Sul')`);
      const depois = await UsuarioEmpresaService.listarEmpresasPermitidas(11, { db });
      assert.ok(depois.some((e) => Number(e.id) === 4), 'empresa nova deve entrar automaticamente');
    } finally { await close(db); }
  });

  it('ESPECÍFICAS sem vínculo: acesso bloqueado, nunca implícito', async () => {
    const db = await base();
    try {
      const permitidas = await UsuarioEmpresaService.listarEmpresasPermitidas(12, { db });
      assert.equal(permitidas.length, 0);
      assert.equal(await UsuarioEmpresaService.usuarioPodeAcessarEmpresa(12, 1, { db }), false);
    } finally { await close(db); }
  });

  it('admin operacional continua vendo todas as empresas', async () => {
    const db = await base();
    try {
      const permitidas = await UsuarioEmpresaService.listarEmpresasPermitidas(
        { id: 13, perfil: 'ADMIN' }, { db }
      );
      assert.deepEqual(permitidas.map((e) => Number(e.id)).sort(), [1, 2, 3]);
    } finally { await close(db); }
  });

  it('definirAbrangenciaEmpresa valida modo e persiste', async () => {
    const db = await base();
    try {
      await assert.rejects(
        UsuarioEmpresaService.definirAbrangenciaEmpresa(10, 'PARCIAL', { db }),
        (err) => err && err.code === 'ABRANGENCIA_INVALIDA'
      );
      const out = await UsuarioEmpresaService.definirAbrangenciaEmpresa(10, 'TODAS', { db });
      assert.equal(out.modo, 'TODAS');
      const obtido = await UsuarioEmpresaService.obterAbrangenciaEmpresa(10, { db });
      assert.equal(obtido.modo, 'TODAS');
      // Após TODAS, João acessa todas mesmo com vínculo só na empresa 2.
      const permitidas = await UsuarioEmpresaService.listarEmpresasPermitidas(10, { db });
      assert.deepEqual(permitidas.map((e) => Number(e.id)).sort(), [1, 2, 3]);
    } finally { await close(db); }
  });

  it('permissão por empresa: linha explícita sobrepõe o global; sem linha herda global', async () => {
    const db = await base();
    try {
      // João tem pdv global=1 e vínculo só na empresa 2.
      assert.equal(await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(10, 2, 'pdv', { db }), true);
      // Empresa 1 não é acessível — permissão por empresa não deve nem consultar.
      // caixa.suprimento não existe no global → negado.
      assert.equal(await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(10, 2, 'caixa.suprimento', { db }), false);
      // Linha explícita negando na empresa 2 sobrepõe o global permitido.
      await UsuarioEmpresaService.definirPermissaoEmpresa(10, 2, 'pdv', 0, { db });
      assert.equal(await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(10, 2, 'pdv', { db }), false);
      // Concedendo permissão nova só na empresa 2.
      await UsuarioEmpresaService.definirPermissaoEmpresa(10, 2, 'caixa', 1, { db });
      const mapa = await UsuarioEmpresaService.listarPermissoesEmpresa(10, 2, { db });
      assert.equal(mapa.permissoes['pdv'], 0);
      assert.equal(mapa.permissoes['caixa'], 1);
    } finally { await close(db); }
  });

  it('aplica HERDAR/PERMITIR/NEGAR e mantém os overrides isolados por empresa', async () => {
    const db = await base();
    try {
      await run(db,
        'INSERT INTO usuario_permissoes (usuario_id, permissao, permitido) VALUES (10, ?, 1)',
        ['vendas']
      );
      await run(db,
        `INSERT INTO usuario_empresa_permissoes
          (usuario_id, empresa_id, permissao, permitido) VALUES (10, 2, 'nfe_emitir', 1)`
      );
      await UsuarioEmpresaService.definirPermissoesEmpresa(
        10, 2, estadosPermissoes({ vendas: 'NEGAR', pdv: 'PERMITIR' }), { db }
      );
      assert.equal(await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(10, 2, 'vendas', { db }), false);
      assert.equal(await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(10, 2, 'pdv', { db }), true);
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(10, 2, { db })).permissoes,
        { nfe_emitir: 1, vendas: 0, pdv: 1 }
      );

      await UsuarioEmpresaService.definirPermissoesEmpresa(
        10, 2, estadosPermissoes({ vendas: 'HERDAR', pdv: 'HERDAR' }), { db }
      );
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(10, 2, { db })).permissoes,
        { nfe_emitir: 1 }
      );
      assert.equal(await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(10, 2, 'vendas', { db }), true);

      await UsuarioEmpresaService.definirPermissoesEmpresa(
        13, 1, estadosPermissoes({ vendas: 'NEGAR' }), { db }
      );
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(10, 2, { db })).permissoes,
        { nfe_emitir: 1 }
      );
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(13, 1, { db })).permissoes,
        { vendas: 0 }
      );
    } finally { await close(db); }
  });

  it('rejeita lotes incompletos/invalidos antes da escrita e não altera overrides anteriores', async () => {
    const db = await base();
    try {
      await run(db,
        'INSERT INTO usuario_empresa_permissoes (usuario_id, empresa_id, permissao, permitido) VALUES (10, 2, ?, 0)',
        ['vendas']
      );
      await assert.rejects(
        UsuarioEmpresaService.definirPermissoesEmpresa(10, 2, [], { db }),
        (err) => err.code === 'PERMISSOES_EMPRESA_INCOMPLETAS'
      );
      await assert.rejects(
        UsuarioEmpresaService.definirPermissoesEmpresa(
          10, 2, estadosPermissoes({ vendas: 'ALLOW' }), { db }
        ),
        (err) => err.code === 'ESTADO_PERMISSAO_EMPRESA_INVALIDO'
      );
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(10, 2, { db })).permissoes,
        { vendas: 0 }
      );
    } finally { await close(db); }
  });

  it('faz rollback integral da gravação empresarial se qualquer inserção falhar', async () => {
    const db = await base();
    try {
      await run(db,
        `INSERT INTO usuario_empresa_permissoes
          (usuario_id, empresa_id, permissao, permitido) VALUES
          (10, 2, 'vendas', 0), (10, 2, 'pdv', 1), (10, 2, 'nfe_emitir', 1)`
      );
      await run(db, `CREATE TRIGGER falha_permissao_empresa
        BEFORE INSERT ON usuario_empresa_permissoes
        WHEN NEW.permissao = 'produtos'
        BEGIN SELECT RAISE(FAIL, 'falha simulada de permissão empresarial'); END`);

      await assert.rejects(
        UsuarioEmpresaService.definirPermissoesEmpresa(
          10,
          2,
          estadosPermissoes({ vendas: 'PERMITIR', produtos: 'PERMITIR' }),
          { db }
        ),
        /falha simulada de permissão empresarial/
      );
      assert.deepEqual(
        await new Promise((resolve, reject) => db.all(
          `SELECT permissao, permitido FROM usuario_empresa_permissoes
           WHERE usuario_id = 10 AND empresa_id = 2 ORDER BY permissao`,
          (err, rows) => (err ? reject(err) : resolve(rows))
        )),
        [
          { permissao: 'nfe_emitir', permitido: 1 },
          { permissao: 'pdv', permitido: 1 },
          { permissao: 'vendas', permitido: 0 }
        ]
      );
    } finally { await close(db); }
  });

  it('serializa lotes simultâneos sem misturar estados de permissões', async () => {
    const db = await base();
    try {
      await Promise.all([
        UsuarioEmpresaService.definirPermissoesEmpresa(
          10, 2, estadosPermissoes({ vendas: 'PERMITIR', pdv: 'NEGAR' }), { db }
        ),
        UsuarioEmpresaService.definirPermissoesEmpresa(
          10, 2, estadosPermissoes({ vendas: 'NEGAR', pdv: 'PERMITIR' }), { db }
        )
      ]);
      const { permissoes } = await UsuarioEmpresaService.listarPermissoesEmpresa(10, 2, { db });
      assert.ok(
        (permissoes.vendas === 1 && permissoes.pdv === 0) ||
        (permissoes.vendas === 0 && permissoes.pdv === 1)
      );
    } finally { await close(db); }
  });

  it('lote global falha atomicamente antes/depois de empresas intermediárias', async () => {
    const db = await base();
    try {
      await run(db,
        `INSERT OR IGNORE INTO usuario_empresas
          (usuario_id, empresa_id, ativo) VALUES
          (10, 1, 1), (10, 3, 1)`
      );
      await run(db,
        `INSERT INTO usuario_empresa_permissoes
          (usuario_id, empresa_id, permissao, permitido) VALUES
          (10, 1, 'vendas', 0), (10, 2, 'vendas', 1), (10, 3, 'vendas', 0)`
      );
      await run(db, `CREATE TRIGGER falha_lote_empresa2
        BEFORE INSERT ON usuario_empresa_permissoes
        WHEN NEW.empresa_id = 2 AND NEW.permissao = 'produtos'
        BEGIN SELECT RAISE(FAIL, 'falha controlada empresa intermediária'); END`);

      const lote = [1, 2, 3].map((empresaId) => ({
        empresaId,
        permissoes: estadosPermissoes({
          vendas: 'PERMITIR',
          produtos: empresaId === 2 ? 'PERMITIR' : 'HERDAR'
        })
      }));

      await assert.rejects(
        UsuarioEmpresaService.definirLotePermissoesEmpresa(10, lote, { db }),
        /falha controlada empresa intermediária/
      );
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(10, 1, { db })).permissoes,
        { vendas: 0 }
      );
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(10, 2, { db })).permissoes,
        { vendas: 1 }
      );
      assert.deepEqual(
        (await UsuarioEmpresaService.listarPermissoesEmpresa(10, 3, { db })).permissoes,
        { vendas: 0 }
      );
    } finally { await close(db); }
  });

  it('endpoint legado rejeita permissões desconhecidas e valores de permitido inválidos', async () => {
    const db = await base();
    try {
      await assert.rejects(
        UsuarioEmpresaService.definirPermissaoEmpresa(10, 2, 'desconhecida', 1, { db }),
        (err) => err.code === 'PERMISSAO_EMPRESA_DESCONHECIDA'
      );
      for (const valor of [null, 'garbage', 2, -1, {}, []]) {
        await assert.rejects(
          UsuarioEmpresaService.definirPermissaoEmpresa(10, 2, 'vendas', valor, { db }),
          (err) => err.code === 'PERMISSAO_EMPRESA_VALOR_INVALIDO'
        );
      }
      await UsuarioEmpresaService.definirPermissaoEmpresa(10, 2, 'vendas', false, { db });
      await UsuarioEmpresaService.definirPermissaoEmpresa(10, 2, 'vendas', true, { db });
      assert.equal(await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(10, 2, 'vendas', { db }), true);
    } finally { await close(db); }
  });

  it('acesso mínimo no login NÃO sara ESPECÍFICAS sem vínculo (sem implícito)', async () => {
    const db = await base();
    try {
      // usuário 12: ESPECÍFICAS e zero vínculos — deve permanecer bloqueado.
      const acesso = await UsuarioEmpresaService.garantirAcessoEmpresarialMinimo(
        { id: 12, role: 'operador' }, { db }
      );
      assert.equal(acesso.healed, false);
      assert.equal(acesso.empresas.length, 0);
      const permitidas = await UsuarioEmpresaService.listarEmpresasPermitidas(12, { db });
      assert.equal(permitidas.length, 0);
      // lista explícita vazia no PUT equivale a inativar todos os vínculos:
      // nenhum vínculo antigo permanece (item 9).
      await UsuarioEmpresaService.inativarVinculo(10, 2, { db });
      const depois = await UsuarioEmpresaService.listarEmpresasPermitidas(10, { db });
      assert.equal(depois.length, 0);
    } finally { await close(db); }
  });
});
