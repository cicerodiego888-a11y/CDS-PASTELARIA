/**
 * Autorização usuário ↔ empresa (Fase 2 / 03.3).
 * Camada de vínculo sobre empresaContexto. Não altera JWT, login ou estoque.
 *
 * @module services/empresas/UsuarioEmpresaService
 */
'use strict';

const EmpresaService = require('./EmpresaService');
const { DEFINICOES_EFETIVAS } = require('../usuarios/catalogoPermissoesUsuarios');
const {
  quoteSqliteText,
  executarEmTransacao
} = require('../SqliteScriptTransaction');

const PERMISSOES_EMPRESA_EFETIVAS = DEFINICOES_EFETIVAS
  .filter((permissao) => permissao.selecionavel)
  .map((permissao) => permissao.id);
const IDS_PERMISSOES_EMPRESA_EFETIVAS = new Set(PERMISSOES_EMPRESA_EFETIVAS);

function erroVinculo(code, message, status, extra = {}) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  Object.assign(err, extra);
  return err;
}

function getDb(dbInjected) {
  if (dbInjected) return dbInjected;
  return require('../../database');
}

function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
  });
}

function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
  });
}

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function resolverUsuarioId(fonte) {
  if (fonte == null || fonte === '') return null;
  if (typeof fonte === 'number' || typeof fonte === 'string') {
    const n = Number(fonte);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  if (typeof fonte === 'object') {
    const raw = fonte.id != null
      ? fonte.id
      : (fonte.usuario_id != null ? fonte.usuario_id : fonte.usuarioId);
    const n = Number(raw);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  return null;
}

function exigirUsuarioId(fonte) {
  const id = resolverUsuarioId(fonte);
  if (id == null) {
    throw erroVinculo(
      'USUARIO_OBRIGATORIO',
      'usuarioId é obrigatório para autorização empresarial.',
      400
    );
  }
  return id;
}

/**
 * Administrador operacional: mesma faixa de empresas do SUPER ADMIN.
 * Perfil ADMIN entra mesmo sem role admin. Não inclui configurações avançadas.
 * Não grava vínculo.
 */
function administradorOperacional(usuario) {
  if (!usuario || typeof usuario !== 'object') return false;
  const role = String(usuario.role || '').trim().toLowerCase();
  const perfil = String(usuario.perfil || '').trim().toUpperCase();
  return role === 'admin' || perfil === 'ADMIN' || perfil === 'SUPER_ADMIN';
}

function sujeitoAutorizacao(usuarioFonte, opts = {}) {
  if (usuarioFonte && typeof usuarioFonte === 'object') return usuarioFonte;
  if (opts.user && typeof opts.user === 'object') return opts.user;
  if (opts.usuario && typeof opts.usuario === 'object') return opts.usuario;
  return null;
}

const ABRANGENCIAS_EMPRESA = Object.freeze(['TODAS', 'ESPECIFICAS']);

function normalizarAbrangencia(valor) {
  const v = String(valor == null ? '' : valor).trim().toUpperCase();
  return ABRANGENCIAS_EMPRESA.includes(v) ? v : 'ESPECIFICAS';
}

/**
 * Hidrata o sujeito com dados de autorização (perfil/role/abrangência).
 * Sem isso, um {id} numérico seria tratado como operador restrito.
 */
async function resolverSujeitoAutorizacao(usuarioFonte, opts = {}) {
  const uid = resolverUsuarioId(usuarioFonte);
  let sujeito = sujeitoAutorizacao(usuarioFonte, opts);
  const precisaHidratar = !sujeito
    || administradorOperacional(sujeito) === false && sujeito.empresa_abrangencia == null
    || (sujeito.id == null && uid != null);
  if (!precisaHidratar && sujeito && sujeito.empresa_abrangencia != null) return sujeito;
  if (uid == null) return sujeito;
  try {
    const db = getDb(opts.db);
    const row = await dbGet(
      db,
      `SELECT id, role, COALESCE(perfil, 'USUARIO') AS perfil,
              COALESCE(empresa_abrangencia, 'ESPECIFICAS') AS empresa_abrangencia
       FROM usuarios WHERE id = ? LIMIT 1`,
      [uid]
    );
    if (row) {
      return {
        ...(sujeito && typeof sujeito === 'object' ? sujeito : {}),
        ...row
      };
    }
  } catch (_e) {
    /* schema sem colunas novas: segue com sujeito atual */
  }
  return sujeito;
}

/**
 * Abrangência TODAS: usuário opera em todas as empresas ativas (inclusive
 * futuras), sem depender de vínculo linha a linha. Não é admin operacional:
 * permissões administrativas continuam exigindo perfil admin.
 */
function abrangenciaTodasEmpresas(sujeito) {
  if (!sujeito || typeof sujeito !== 'object') return false;
  return normalizarAbrangencia(sujeito.empresa_abrangencia) === 'TODAS';
}

/**
 * Escopo de empresas do usuário: TODAS → todas as ativas; ESPECIFICAS →
 * vínculos ativos; admin operacional → todas (comportamento já existente).
 */
async function empresasAutorizadasDoUsuario(usuarioFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const db = getDb(opts.db);
  const sujeito = await resolverSujeitoAutorizacao(usuarioFonte, opts);

  if (administradorOperacional(sujeito) || abrangenciaTodasEmpresas(sujeito)) {
    const ativas = await EmpresaService.listarEmpresas({ ativo: 1 }, { db });
    return ativas.map((empresa) => Number(empresa.id)).filter((id) => Number.isInteger(id) && id > 0);
  }

  const rows = await dbAll(
    db,
    `SELECT ue.empresa_id AS id
     FROM usuario_empresas ue
     INNER JOIN empresas e ON e.id = ue.empresa_id
     WHERE ue.usuario_id = ?
       AND COALESCE(ue.ativo, 0) = 1
       AND COALESCE(e.ativo, 0) = 1`,
    [uid]
  );
  return rows.map((r) => Number(r.id)).filter((id) => Number.isInteger(id) && id > 0);
}

async function obterAbrangenciaEmpresa(usuarioFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const db = getDb(opts.db);
  const row = await dbGet(
    db,
    `SELECT COALESCE(empresa_abrangencia, 'ESPECIFICAS') AS empresa_abrangencia
     FROM usuarios WHERE id = ? LIMIT 1`,
    [uid]
  );
  return {
    usuario_id: uid,
    modo: row ? normalizarAbrangencia(row.empresa_abrangencia) : 'ESPECIFICAS'
  };
}

/**
 * Define abrangência. 'ESPECIFICAS' sem nenhum vínculo ativo resulta em
 * acesso bloqueado (listarEmpresasPermitidas devolve lista vazia) — nunca
 * autorização implícita.
 */
async function definirAbrangenciaEmpresa(usuarioFonte, modo, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const normalizado = normalizarAbrangencia(modo);
  const informado = String(modo == null ? '' : modo).trim().toUpperCase();
  if (!ABRANGENCIAS_EMPRESA.includes(informado)) {
    throw erroVinculo(
      'ABRANGENCIA_INVALIDA',
      "Abrangência deve ser 'TODAS' ou 'ESPECIFICAS'.",
      400
    );
  }
  const db = getDb(opts.db);
  await dbRun(
    db,
    `UPDATE usuarios SET empresa_abrangencia = ? WHERE id = ?`,
    [normalizado, uid]
  );
  return { usuario_id: uid, modo: normalizado };
}

async function buscarVinculo(usuarioId, empresaId, opts = {}) {
  const db = getDb(opts.db);
  return dbGet(
    db,
    `SELECT * FROM usuario_empresas WHERE usuario_id = ? AND empresa_id = ? LIMIT 1`,
    [usuarioId, empresaId]
  );
}

async function usuarioPodeAcessarEmpresa(usuarioId, empresaId, opts = {}) {
  const uid = resolverUsuarioId(usuarioId);
  const eid = Number(empresaId);
  if (!uid || !Number.isInteger(eid) || eid <= 0) return false;

  if (administradorOperacional(sujeitoAutorizacao(usuarioId, opts))) {
    try {
      const empresa = await EmpresaService.buscarEmpresaPorId(eid, opts);
      return !!(empresa && empresa.ativo === 1);
    } catch (err) {
      if (err && err.code === 'EMPRESA_NAO_ENCONTRADA') return false;
      throw err;
    }
  }

  // Abrangência TODAS (e admin operacional): todas as empresas ativas,
  // inclusive as cadastradas futuramente — sem vínculo linha a linha.
  const sujeitoCompleto = await resolverSujeitoAutorizacao(usuarioId, opts);
  if (administradorOperacional(sujeitoCompleto) || abrangenciaTodasEmpresas(sujeitoCompleto)) {
    try {
      const empresa = await EmpresaService.buscarEmpresaPorId(eid, opts);
      return !!(empresa && empresa.ativo === 1);
    } catch (err) {
      if (err && err.code === 'EMPRESA_NAO_ENCONTRADA') return false;
      throw err;
    }
  }

  const vinculo = await buscarVinculo(uid, eid, opts);
  if (!vinculo || Number(vinculo.ativo) !== 1) return false;

  try {
    const empresa = await EmpresaService.buscarEmpresaPorId(eid, opts);
    return empresa && empresa.ativo === 1;
  } catch (err) {
    if (err && err.code === 'EMPRESA_NAO_ENCONTRADA') return false;
    throw err;
  }
}

async function exigirEmpresaAutorizada(usuarioFonte, empresaId, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const eid = Number(empresaId);
  if (!Number.isInteger(eid) || eid <= 0) {
    throw erroVinculo('EMPRESA_ID_OBRIGATORIO', 'empresaId é obrigatório.', 400);
  }

  const autorizado = await usuarioPodeAcessarEmpresa(usuarioFonte, eid, opts);
  if (!autorizado) {
    throw erroVinculo(
      'EMPRESA_NAO_AUTORIZADA',
      'Usuário não está autorizado a usar esta empresa.',
      403,
      { usuario_id: uid, empresa_id: eid }
    );
  }
  return { usuarioId: uid, empresaId: eid };
}

/**
 * Empresas ativas + vínculo ativo — para o seletor.
 */
async function listarEmpresasPermitidas(usuarioFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const db = getDb(opts.db);

  // Aceita objeto (req.user) ou, se só veio ID, hidrata perfil/role do banco
  // para não tratar ADMIN/SUPER_ADMIN como operador restrito a vínculos.
  let sujeito = sujeitoAutorizacao(usuarioFonte, opts);
  if (!administradorOperacional(sujeito)) {
    try {
      const row = await dbGet(
        db,
        `SELECT id, role, COALESCE(perfil, 'USUARIO') AS perfil,
                COALESCE(empresa_abrangencia, 'ESPECIFICAS') AS empresa_abrangencia
         FROM usuarios
         WHERE id = ?
         LIMIT 1`,
        [uid]
      );
      if (row) sujeito = row;
    } catch (_e) {
      /* schema sem usuarios: segue com sujeito atual */
    }
  }

  if (administradorOperacional(sujeito) || abrangenciaTodasEmpresas(sujeito)) {
    const ativas = await EmpresaService.listarEmpresas({ ativo: 1 }, { db });
    return ativas.map((empresa) => EmpresaService.dtoContextoEmpresa(empresa));
  }

  const rows = await dbAll(
    db,
    `SELECT e.id, e.cnpj, e.razao_social, e.nome_fantasia
     FROM usuario_empresas ue
     INNER JOIN empresas e ON e.id = ue.empresa_id
     WHERE ue.usuario_id = ?
       AND COALESCE(ue.ativo, 0) = 1
       AND COALESCE(e.ativo, 0) = 1
     ORDER BY e.razao_social COLLATE NOCASE, e.id`,
    [uid]
  );
  return rows.map((row) => EmpresaService.dtoContextoEmpresa(row));
}

/**
 * Todos os vínculos do usuário (admin), inclusive inativos.
 */
async function listarVinculosDoUsuario(usuarioFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const db = getDb(opts.db);

  const rows = await dbAll(
    db,
    `SELECT
        ue.id AS vinculo_id,
        ue.usuario_id,
        ue.empresa_id,
        ue.ativo AS vinculo_ativo,
        e.cnpj,
        e.razao_social,
        e.nome_fantasia,
        e.ativo AS empresa_ativa
     FROM usuario_empresas ue
     INNER JOIN empresas e ON e.id = ue.empresa_id
     WHERE ue.usuario_id = ?
     ORDER BY e.razao_social COLLATE NOCASE, e.id`,
    [uid]
  );
  return rows.map((row) => ({
    vinculo_id: Number(row.vinculo_id),
    usuario_id: Number(row.usuario_id),
    empresa_id: Number(row.empresa_id),
    ativo: Number(row.vinculo_ativo) === 1 ? 1 : 0,
    empresa: EmpresaService.dtoContextoEmpresa({
      id: row.empresa_id,
      cnpj: row.cnpj,
      razao_social: row.razao_social,
      nome_fantasia: row.nome_fantasia
    }),
    empresa_ativa: Number(row.empresa_ativa) === 1 ? 1 : 0
  }));
}

async function vincularUsuarioEmpresa(usuarioFonte, empresaFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const { resolverEmpresaId } = require('../fiscalNaoFiscal/empresaContexto');
  const eid = resolverEmpresaId(empresaFonte);
  if (eid == null) {
    throw erroVinculo('EMPRESA_ID_OBRIGATORIO', 'empresaId é obrigatório.', 400);
  }

  await EmpresaService.buscarEmpresaPorId(eid, opts);

  const db = getDb(opts.db);
  const existente = await buscarVinculo(uid, eid, { db });

  if (existente && Number(existente.ativo) === 1) {
    throw erroVinculo(
      'VINCULO_EMPRESA_DUPLICADO',
      'Este usuário já está vinculado a esta empresa.',
      409,
      { usuario_id: uid, empresa_id: eid }
    );
  }

  if (existente) {
    await dbRun(
      db,
      `UPDATE usuario_empresas SET ativo = 1, updated_at = CURRENT_TIMESTAMP
       WHERE usuario_id = ? AND empresa_id = ?`,
      [uid, eid]
    );
  } else {
    try {
      await dbRun(
        db,
        `INSERT INTO usuario_empresas (usuario_id, empresa_id, ativo, created_at, updated_at)
         VALUES (?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [uid, eid]
      );
    } catch (err) {
      const msg = String(err && err.message ? err.message : '');
      if (/UNIQUE/i.test(msg)) {
        throw erroVinculo(
          'VINCULO_EMPRESA_DUPLICADO',
          'Este usuário já está vinculado a esta empresa.',
          409,
          { usuario_id: uid, empresa_id: eid }
        );
      }
      throw err;
    }
  }

  return buscarVinculo(uid, eid, { db });
}

async function inativarVinculo(usuarioFonte, empresaFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const { resolverEmpresaId } = require('../fiscalNaoFiscal/empresaContexto');
  const eid = resolverEmpresaId(empresaFonte);
  if (eid == null) {
    throw erroVinculo('EMPRESA_ID_OBRIGATORIO', 'empresaId é obrigatório.', 400);
  }

  const existente = await buscarVinculo(uid, eid, opts);
  if (!existente) {
    throw erroVinculo(
      'VINCULO_NAO_ENCONTRADO',
      'Vínculo usuário-empresa não encontrado.',
      404,
      { usuario_id: uid, empresa_id: eid }
    );
  }
  if (Number(existente.ativo) === 0) {
    throw erroVinculo(
      'VINCULO_JA_INATIVO',
      'Vínculo já está inativo.',
      409,
      { usuario_id: uid, empresa_id: eid }
    );
  }

  const db = getDb(opts.db);
  await dbRun(
    db,
    `UPDATE usuario_empresas SET ativo = 0, updated_at = CURRENT_TIMESTAMP
     WHERE usuario_id = ? AND empresa_id = ?`,
    [uid, eid]
  );
  return buscarVinculo(uid, eid, { db });
}

/**
 * Garante vínculos ativos com todas as empresas ativas (idempotente).
 * Usado no cadastro/reativação de operador — sem isso o PDV fica sem X-Empresa-Id.
 */
async function assegurarVinculosEmpresasAtivas(usuarioFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const db = getDb(opts.db);
  const ativas = await EmpresaService.listarEmpresas({ ativo: 1 }, { db });
  const vinculados = [];
  for (const empresa of ativas) {
    const eid = Number(empresa.id);
    if (!Number.isInteger(eid) || eid <= 0) continue;
    const existente = await buscarVinculo(uid, eid, { db });
    if (existente && Number(existente.ativo) === 1) {
      vinculados.push(existente);
      continue;
    }
    if (existente) {
      await dbRun(
        db,
        `UPDATE usuario_empresas SET ativo = 1, updated_at = CURRENT_TIMESTAMP
         WHERE usuario_id = ? AND empresa_id = ?`,
        [uid, eid]
      );
      vinculados.push(await buscarVinculo(uid, eid, { db }));
      continue;
    }
    await dbRun(
      db,
      `INSERT INTO usuario_empresas (usuario_id, empresa_id, ativo, created_at, updated_at)
       VALUES (?, ?, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [uid, eid]
    );
    vinculados.push(await buscarVinculo(uid, eid, { db }));
  }
  return vinculados;
}

/**
 * Garante que o usuário consiga operar com contexto empresarial.
 * - Admin operacional: não grava vínculo (já vê todas).
 * - Demais: se não houver nenhuma empresa disponível, vincula às ativas.
 * Não sobrescreve vínculo seletivo existente (só age quando a lista está vazia).
 */
async function garantirAcessoEmpresarialMinimo(usuarioFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const sujeito = sujeitoAutorizacao(usuarioFonte, opts) || { id: uid };
  const db = getDb(opts.db);

  if (administradorOperacional(sujeito)) {
    const empresas = await listarEmpresasPermitidas(sujeito, { db, user: sujeito });
    return {
      usuario_id: uid,
      admin_operacional: true,
      healed: false,
      empresas
    };
  }

  let empresas = await listarEmpresasPermitidas(sujeito, { db, user: sujeito });
  if (empresas.length > 0) {
    return {
      usuario_id: uid,
      admin_operacional: false,
      healed: false,
      empresas
    };
  }

  // Sprint 01 — ESPECÍFICAS sem vínculo NÃO recebe auto-vínculo implícito:
  // o usuário permanece bloqueado até autorização explícita. TODAS e admin
  // já retornam lista cheia acima, então o heal legado foi removido.
  empresas = await listarEmpresasPermitidas(sujeito, { db, user: sujeito });
  return {
    usuario_id: uid,
    admin_operacional: false,
    healed: false,
    empresas
  };
}

/* ------------------------------------------------------------------ */
/* Permissões operacionais por empresa (usuario_empresa_permissoes)    */
/* ------------------------------------------------------------------ */

/**
 * Lista as permissões configuradas para (usuario, empresa).
 * Retorna mapa permissao -> permitido (1|0). Sem linhas = herda o global.
 */
async function listarPermissoesEmpresa(usuarioFonte, empresaFonte, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const { resolverEmpresaId } = require('../fiscalNaoFiscal/empresaContexto');
  const eid = resolverEmpresaId(empresaFonte);
  if (eid == null) {
    throw erroVinculo('EMPRESA_ID_OBRIGATORIO', 'empresaId é obrigatório.', 400);
  }
  const db = getDb(opts.db);
  await EmpresaService.buscarEmpresaPorId(eid, opts);
  await exigirEmpresaAutorizada(usuarioFonte, eid, opts);
  const rows = await dbAll(
    db,
    `SELECT permissao, permitido FROM usuario_empresa_permissoes
     WHERE usuario_id = ? AND empresa_id = ?`,
    [uid, eid]
  );
  const mapa = {};
  for (const r of rows) mapa[String(r.permissao)] = Number(r.permitido) === 1 ? 1 : 0;
  return { usuario_id: uid, empresa_id: eid, permissoes: mapa };
}

/**
 * Define uma permissão operacional do usuário dentro de uma empresa.
 * Upsert em usuario_empresa_permissoes — não toca usuario_permissoes global.
 */
async function definirPermissaoEmpresa(usuarioFonte, empresaFonte, permissao, permitido, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const { resolverEmpresaId } = require('../fiscalNaoFiscal/empresaContexto');
  const eid = resolverEmpresaId(empresaFonte);
  const nome = String(permissao || '').trim();
  if (eid == null || !nome) {
    throw erroVinculo('PARAMETRO_OBRIGATORIO', 'empresaId e permissao são obrigatórios.', 400);
  }
  if (!IDS_PERMISSOES_EMPRESA_EFETIVAS.has(nome)) {
    throw erroVinculo(
      'PERMISSAO_EMPRESA_DESCONHECIDA',
      `Permissão empresarial desconhecida: ${nome}.`,
      400
    );
  }
  const db = getDb(opts.db);
  await EmpresaService.buscarEmpresaPorId(eid, opts);
  await exigirEmpresaAutorizada(usuarioFonte, eid, opts);
  if (permitido !== 0 && permitido !== 1 &&
      permitido !== false && permitido !== true) {
    throw erroVinculo(
      'PERMISSAO_EMPRESA_VALOR_INVALIDO',
      'permitido deve ser 0, 1, false ou true.',
      400
    );
  }
  const valor = permitido === 0 || permitido === false ? 0 : 1;
  await dbRun(
    db,
    `INSERT INTO usuario_empresa_permissoes (usuario_id, empresa_id, permissao, permitido, created_at, updated_at)
     VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
     ON CONFLICT(usuario_id, empresa_id, permissao)
     DO UPDATE SET permitido = excluded.permitido, updated_at = CURRENT_TIMESTAMP`,
    [uid, eid, nome, valor]
  );
  return { usuario_id: uid, empresa_id: eid, permissao: nome, permitido: valor };
}

function normalizarEstadosPermissoesEmpresa(estados) {
  if (!Array.isArray(estados)) {
    throw erroVinculo(
      'PERMISSOES_EMPRESA_INVALIDAS',
      'A lista de permissões empresariais deve ser um array.',
      400
    );
  }

  const porId = new Map();
  for (const item of estados) {
    const permissao = item && typeof item.permissao === 'string'
      ? item.permissao.trim()
      : '';
    const estado = item && typeof item.estado === 'string'
      ? item.estado.trim().toUpperCase()
      : '';
    if (!IDS_PERMISSOES_EMPRESA_EFETIVAS.has(permissao)) {
      throw erroVinculo(
        'PERMISSAO_EMPRESA_DESCONHECIDA',
        `Permissão empresarial não integrada ou desconhecida: ${permissao || '(vazia)'}.`,
        400
      );
    }
    if (porId.has(permissao)) {
      throw erroVinculo(
        'PERMISSAO_EMPRESA_DUPLICADA',
        `A permissão empresarial ${permissao} foi informada mais de uma vez.`,
        400
      );
    }
    if (!['HERDAR', 'PERMITIR', 'NEGAR'].includes(estado)) {
      throw erroVinculo(
        'ESTADO_PERMISSAO_EMPRESA_INVALIDO',
        `Estado inválido para a permissão empresarial ${permissao}.`,
        400
      );
    }
    porId.set(permissao, estado);
  }

  if (porId.size !== PERMISSOES_EMPRESA_EFETIVAS.length) {
    throw erroVinculo(
      'PERMISSOES_EMPRESA_INCOMPLETAS',
      'É necessário informar HERDAR, PERMITIR ou NEGAR para todas as permissões efetivas.',
      400
    );
  }
  return PERMISSOES_EMPRESA_EFETIVAS.map((permissao) => ({
    permissao,
    estado: porId.get(permissao)
  }));
}

/**
 * Substitui atomicamente os overrides efetivos de uma empresa.
 * HERDAR remove a linha; PERMITIR e NEGAR gravam o valor explícito.
 */
async function definirPermissoesEmpresa(usuarioFonte, empresaFonte, estados, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const { resolverEmpresaId } = require('../fiscalNaoFiscal/empresaContexto');
  const eid = resolverEmpresaId(empresaFonte);
  if (eid == null) {
    throw erroVinculo('EMPRESA_ID_OBRIGATORIO', 'empresaId é obrigatório.', 400);
  }
  const normalizados = normalizarEstadosPermissoesEmpresa(estados);
  const db = getDb(opts.db);
  await EmpresaService.buscarEmpresaPorId(eid, opts);
  await exigirEmpresaAutorizada(usuarioFonte, eid, opts);

  await executarEmTransacao(db, async (connection) => {
    await new Promise((resolve, reject) => {
      connection.run(
        `DELETE FROM usuario_empresa_permissoes
         WHERE usuario_id = ? AND empresa_id = ? AND permissao IN (${PERMISSOES_EMPRESA_EFETIVAS.map(() => '?').join(', ')})`,
        [uid, eid, ...PERMISSOES_EMPRESA_EFETIVAS],
        (error) => (error ? reject(error) : resolve())
      );
    });
    for (const item of normalizados) {
      if (item.estado === 'HERDAR') continue;
      await new Promise((resolve, reject) => {
        connection.run(
          `INSERT INTO usuario_empresa_permissoes
            (usuario_id, empresa_id, permissao, permitido, created_at, updated_at)
           VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
          [uid, eid, item.permissao, item.estado === 'PERMITIR' ? 1 : 0],
          (error) => (error ? reject(error) : resolve())
        );
      });
    }
  });
  const explicitas = normalizados.filter((item) => item.estado !== 'HERDAR');
  return {
    usuario_id: uid,
    empresa_id: eid,
    gravadas: explicitas.length,
    herdadas: normalizados.length - explicitas.length
  };
}

function normalizarLotePermissoesEmpresa(lote) {
  if (!Array.isArray(lote) || lote.length === 0) {
    throw erroVinculo(
      'LOTE_PERMISSOES_EMPRESA_INVALIDO',
      'O lote de permissões empresariais deve conter pelo menos uma empresa.',
      400
    );
  }
  const empresas = new Map();
  for (const item of lote) {
    const empresaId = Number(item && item.empresaId);
    if (!Number.isSafeInteger(empresaId) || empresaId <= 0) {
      throw erroVinculo(
        'EMPRESA_ID_OBRIGATORIO',
        'Todo item do lote deve possuir uma empresaId válida.',
        400
      );
    }
    if (empresas.has(empresaId)) {
      throw erroVinculo(
        'EMPRESA_DUPLICADA_LOTE',
        `A empresa ${empresaId} foi informada mais de uma vez.`,
        400
      );
    }
    empresas.set(empresaId, normalizarEstadosPermissoesEmpresa(item.permissoes));
  }
  return [...empresas].map(([empresaId, estados]) => ({ empresaId, estados }));
}

/**
 * Aplica todas as empresas de um lote em uma única transação própria.
 * A validação de empresa/contexto ocorre antes da transação; os DELETE/INSERT
 * executados pela conexão dedicada formam uma única unidade de atomicidade.
 */
async function definirLotePermissoesEmpresa(usuarioFonte, lote, opts = {}) {
  const uid = exigirUsuarioId(usuarioFonte);
  const normalizado = normalizarLotePermissoesEmpresa(lote);
  const db = getDb(opts.db);

  for (const item of normalizado) {
    await EmpresaService.buscarEmpresaPorId(item.empresaId, opts);
    await exigirEmpresaAutorizada(usuarioFonte, item.empresaId, opts);
  }

  await executarEmTransacao(db, async (connection) => {
    for (const item of normalizado) {
      await new Promise((resolve, reject) => {
        connection.run(
          `DELETE FROM usuario_empresa_permissoes
           WHERE usuario_id = ? AND empresa_id = ? AND permissao IN (${PERMISSOES_EMPRESA_EFETIVAS.map(() => '?').join(', ')})`,
          [uid, item.empresaId, ...PERMISSOES_EMPRESA_EFETIVAS],
          (error) => (error ? reject(error) : resolve())
        );
      });
      for (const estado of item.estados) {
        if (estado.estado === 'HERDAR') continue;
        await new Promise((resolve, reject) => {
          connection.run(
            `INSERT INTO usuario_empresa_permissoes
              (usuario_id, empresa_id, permissao, permitido, created_at, updated_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [uid, item.empresaId, estado.permissao, estado.estado === 'PERMITIR' ? 1 : 0],
            (error) => (error ? reject(error) : resolve())
          );
        });
      }
    }
  });

  return {
    usuario_id: uid,
    empresas: normalizado.map((item) => item.empresaId),
    gravadas: true
  };
}

/**
 * Resolve permissão operacional no contexto de uma empresa.
 * Ordem: admin operacional → sempre; linha explícita em
 * usuario_empresa_permissoes → seu valor; sem linha → fallback ao
 * usuario_permissoes global (compatibilidade com o modelo anterior).
 */
async function usuarioTemPermissaoEmpresa(usuarioFonte, empresaFonte, permissao, opts = {}) {
  const nome = String(permissao || '').trim();
  if (!nome) return false;
  const uid = resolverUsuarioId(usuarioFonte);
  const { resolverEmpresaId } = require('../fiscalNaoFiscal/empresaContexto');
  const eid = resolverEmpresaId(empresaFonte);
  if (uid == null || eid == null) return false;

  const sujeito = await resolverSujeitoAutorizacao(usuarioFonte, opts);
  if (administradorOperacional(sujeito)) return true;

  const db = getDb(opts.db);
  const escopada = await dbGet(
    db,
    `SELECT permitido FROM usuario_empresa_permissoes
     WHERE usuario_id = ? AND empresa_id = ? AND permissao = ? LIMIT 1`,
    [uid, eid, nome]
  );
  if (escopada) return Number(escopada.permitido) === 1;

  const global = await dbGet(
    db,
    `SELECT permitido FROM usuario_permissoes
     WHERE usuario_id = ? AND permissao = ? LIMIT 1`,
    [uid, nome]
  );
  return !!(global && Number(global.permitido) === 1);
}

/**
 * Resolve o conjunto de empresas autorizadas para CONSULTA consolidada
 * (históricos, listagens). Fonte: listarEmpresasPermitidas — abrangência
 * TODAS/ESPECÍFICAS da Sprint 01 + vínculos ativos.
 *
 * req.query.empresa_id:
 *   ausente/vazio → apenas a empresa do contexto (req.empresaId), se autorizada;
 *   'todas'/'todos'/'all' → todas as empresas autorizadas do usuário;
 *   <id> → somente essa empresa, validada contra a abrangência.
 *
 * Nunca retorna empresa fora da abrangência; empresa inválida/não autorizada
 * lança erro 403. Lista vazia = nenhuma empresa autorizada (rota deve
 * responder vazio, nunca "todas do banco").
 */
async function resolverEmpresasParaConsulta(req, opts = {}) {
  const db = opts.db || (req && req.db) || getDb(opts.db);
  const usuarioFonte = (req && req.user) || opts.user || opts.usuarioFonte;
  const permitidas = await listarEmpresasPermitidas(usuarioFonte, { db, user: usuarioFonte });
  const idsPermitidos = new Set(
    permitidas
      .map((e) => Number(e && e.id))
      .filter((n) => Number.isInteger(n) && n > 0)
  );

  const bruto = req && req.query ? req.query.empresa_id : undefined;
  if (bruto == null || String(bruto).trim() === '') {
    const ctx = Number(req && req.empresaId);
    return idsPermitidos.has(ctx) ? [ctx] : [];
  }

  const s = String(bruto).trim().toLowerCase();
  if (s === 'todas' || s === 'todos' || s === 'all' || s === '*') {
    return [...idsPermitidos];
  }

  const id = Number(bruto);
  if (!Number.isInteger(id) || id <= 0 || !idsPermitidos.has(id)) {
    throw erroVinculo(
      'EMPRESA_NAO_AUTORIZADA',
      'Empresa não autorizada para esta consulta.',
      403,
      { empresa_id: Number.isInteger(id) ? id : bruto }
    );
  }
  return [id];
}

module.exports = {
  resolverUsuarioId,
  exigirUsuarioId,
  usuarioPodeAcessarEmpresa,
  exigirEmpresaAutorizada,
  listarEmpresasPermitidas,
  administradorOperacional,
  listarVinculosDoUsuario,
  vincularUsuarioEmpresa,
  inativarVinculo,
  buscarVinculo,
  assegurarVinculosEmpresasAtivas,
  garantirAcessoEmpresarialMinimo,
  ABRANGENCIAS_EMPRESA,
  normalizarAbrangencia,
  abrangenciaTodasEmpresas,
  empresasAutorizadasDoUsuario,
  obterAbrangenciaEmpresa,
  definirAbrangenciaEmpresa,
  listarPermissoesEmpresa,
  definirPermissaoEmpresa,
  definirPermissoesEmpresa,
  definirLotePermissoesEmpresa,
  normalizarLotePermissoesEmpresa,
  usuarioTemPermissaoEmpresa,
  resolverEmpresasParaConsulta
};
