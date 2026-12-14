/**
 * Sprint 02 — Caixa individual por funcionário no contexto multiempresa.
 *
 * Identidade da sessão operacional: empresa_id + unidade (terminal_id) + usuario_id
 * (caixa_sessoes.operador_id). O mesmo funcionário pode ter sessões independentes
 * em empresas diferentes; sessões nunca são compartilhadas entre funcionários,
 * empresas ou unidades.
 *
 * "Unidade" operacional do caixa = terminal (ver docs do módulo Caixa/multi-caixa);
 * não existe coluna unidade_id em caixa_sessoes — o discriminador físico é terminal_id.
 *
 * @module services/caixa/CaixaSessaoIndividualService
 */
'use strict';

const UsuarioEmpresaService = require('../empresas/UsuarioEmpresaService');
const { obterSessaoAtivaDaEmpresa } = require('../../utils/caixaSessaoHelpers');

function erroCaixa(code, message, statusCode = 400, extra = {}) {
  const err = new Error(message);
  err.code = code;
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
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

function resolverIds({ empresaId, usuarioId, terminalId }) {
  const emp = Number(empresaId);
  const uid = Number(usuarioId);
  const term = terminalId != null ? Number(terminalId) : null;
  return {
    empresaId: Number.isInteger(emp) && emp > 0 ? emp : null,
    usuarioId: Number.isInteger(uid) && uid > 0 ? uid : null,
    terminalId: Number.isInteger(term) && term > 0 ? term : null
  };
}

/**
 * Sessão aberta do PRÓPRIO funcionário na empresa/unidade informadas.
 * Nunca devolve sessão de outro operador (isolamento por usuario_id).
 */
async function consultarSessaoFuncionario({ db, empresaId, usuarioId, terminalId } = {}) {
  const ids = resolverIds({ empresaId, usuarioId, terminalId });
  if (ids.empresaId == null || ids.usuarioId == null) {
    throw erroCaixa('CAIXA_CONTEXTO_INVALIDO', 'empresa_id e usuario_id são obrigatórios.', 400);
  }
  return new Promise((resolve, reject) => {
    obterSessaoAtivaDaEmpresa(db, {
      empresaId: ids.empresaId,
      terminalId: ids.terminalId,
      operadorId: ids.usuarioId
    }, (err, sessao) => (err ? reject(err) : resolve(sessao || null)));
  });
}

/**
 * Duplicidade: já existe sessão aberta para a mesma combinação
 * empresa + unidade(terminal) + funcionário?
 */
async function sessaoAbertaDoFuncionario({ db, empresaId, usuarioId, terminalId } = {}) {
  return consultarSessaoFuncionario({ db, empresaId, usuarioId, terminalId });
}

/**
 * Verifica se o usuário pode abrir caixa NAQUELA empresa:
 * permissão 'abrir_caixa' com escopo por empresa (linha explícita → fallback global),
 * com bypass administrativo via UsuarioEmpresaService.
 */
async function podeAbrirCaixaNaEmpresa({ usuario, empresaId, db } = {}) {
  const uid = usuario && (usuario.id != null ? usuario.id : usuario.usuario_id);
  if (uid == null) return false;
  try {
    return await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(
      usuario, empresaId, 'abrir_caixa', { db, user: usuario }
    );
  } catch (_e) {
    return false;
  }
}

/**
 * Contexto de caixa do funcionário após troca de empresa no PDV.
 *
 * Retorna:
 *  - { status: 'ABERTO', sessao, empresa_id, terminal_id } — sessão própria recuperada
 *  - { status: 'REQUER_ABERTURA', pode_abrir } — sem sessão; frontend pede abertura
 *  - { status: 'SEM_PERMISSAO_ABERTURA', pode_abrir: false } — sem permissão de abertura
 *
 * Nunca retorna sessão de outro funcionário/empresa/unidade.
 */
async function resolverContextoCaixaFuncionario({
  db,
  usuario,
  empresaId,
  terminalId,
  exigirAutorizacao = true
} = {}) {
  const uid = usuario && (usuario.id != null ? usuario.id : usuario.usuario_id);
  const ids = resolverIds({ empresaId, usuarioId: uid, terminalId });
  if (ids.empresaId == null || ids.usuarioId == null) {
    throw erroCaixa('CAIXA_CONTEXTO_INVALIDO', 'Contexto de caixa exige empresa e usuário válidos.', 400);
  }

  // 1) Abrangência TODAS/ESPECÍFICAS + vínculo — bloqueia empresa não autorizada.
  if (exigirAutorizacao) {
    await UsuarioEmpresaService.exigirEmpresaAutorizada(usuario, ids.empresaId, { db, user: usuario });
  }

  // 2) Sessão própria aberta na empresa/unidade.
  const sessao = await consultarSessaoFuncionario({
    db, empresaId: ids.empresaId, usuarioId: ids.usuarioId, terminalId: ids.terminalId
  });
  if (sessao) {
    return {
      status: 'ABERTO',
      sessao,
      empresa_id: ids.empresaId,
      unidade_id: ids.terminalId,
      usuario_id: ids.usuarioId
    };
  }

  // 3) Sem sessão: avalia permissão de abertura NAQUELA empresa.
  const podeAbrir = await podeAbrirCaixaNaEmpresa({ usuario, empresaId: ids.empresaId, db });
  return {
    status: podeAbrir ? 'REQUER_ABERTURA' : 'SEM_PERMISSAO_ABERTURA',
    pode_abrir: podeAbrir,
    empresa_id: ids.empresaId,
    unidade_id: ids.terminalId,
    usuario_id: ids.usuarioId,
    sessao: null
  };
}

/**
 * Guarda de posse: a sessão pertence ao funcionário informado?
 * Usado antes de recuperar/operar uma sessão existente.
 */
function sessaoPertenceAoFuncionario(sessao, usuarioId) {
  if (!sessao) return false;
  const uid = Number(usuarioId);
  const op = sessao.operador_id != null ? Number(sessao.operador_id) : null;
  return Number.isInteger(uid) && uid > 0 && op === uid;
}

module.exports = {
  consultarSessaoFuncionario,
  sessaoAbertaDoFuncionario,
  podeAbrirCaixaNaEmpresa,
  resolverContextoCaixaFuncionario,
  sessaoPertenceAoFuncionario,
  erroCaixa
};
