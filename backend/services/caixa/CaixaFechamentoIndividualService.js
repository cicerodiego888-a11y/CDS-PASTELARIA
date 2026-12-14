/**
 * Sprint 03 — autorização de fechamento/conferência individual de caixa.
 *
 * Regras:
 * - Fechamento próprio: permissão 'fechar_caixa' com escopo por empresa
 *   (linha explícita em usuario_empresa_permissoes → fallback global).
 * - Caixa de terceiros: permissão ESPECÍFICA 'fechar_caixa_terceiros' /
 *   'consultar_caixa_terceiros' na empresa. Admin/SUPER_ADMIN NÃO recebem
 *   autorização financeira automaticamente — a permissão precisa existir.
 * - Fechamento excepcional: 'fechar_caixa_excepcional' + justificativa obrigatória.
 * - Divergência de conferência: justificativa obrigatória.
 *
 * @module services/caixa/CaixaFechamentoIndividualService
 */
'use strict';

const UsuarioEmpresaService = require('../empresas/UsuarioEmpresaService');

function erroFechamento(code, message, statusCode = 400, extra = {}) {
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

function resolverUsuarioId(usuario) {
  if (!usuario) return null;
  const id = usuario.id != null ? usuario.id : usuario.usuario_id;
  const n = Number(id);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Permissão financeira de caixa SEM bypass administrativo.
 * Usada para caixa de terceiros: nem ADMIN/SUPER_ADMIN fecha caixa alheio
 * sem permissão explícita na empresa.
 */
async function temPermissaoCaixaEstrita(usuario, empresaId, permissao, opts = {}) {
  const uid = resolverUsuarioId(usuario);
  const eid = Number(empresaId);
  const nome = String(permissao || '').trim();
  if (uid == null || !Number.isInteger(eid) || eid <= 0 || !nome) return false;
  const db = opts.db;
  if (!db || typeof db.get !== 'function') return false;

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
 * A sessão pertence ao próprio funcionário que está operando?
 */
function sessaoDoProprioOperador(sessao, usuario) {
  const uid = resolverUsuarioId(usuario);
  const op = sessao && sessao.operador_id != null ? Number(sessao.operador_id) : null;
  return uid != null && op === uid;
}

/**
 * Autoriza uma tentativa de fechamento de sessão.
 *
 * @param {object} p
 * @param {object} p.usuario        req.user autenticado
 * @param {object} p.sessao         sessão de caixa resolvida (já validada por empresa)
 * @param {number} p.empresaId      empresa do contexto
 * @param {object} p.db
 * @param {boolean} [p.excepcional] fechamento excepcional solicitado
 * @returns {Promise<{proprio:boolean, terceiro:boolean, excepcional:boolean}>}
 */
async function autorizarFechamentoCaixa({ usuario, sessao, empresaId, db, excepcional = false } = {}) {
  if (!sessao || !sessao.id) {
    throw erroFechamento('CAIXA_SESSAO_AUSENTE', 'Sessão de caixa não encontrada para fechamento.', 400);
  }
  const proprio = sessaoDoProprioOperador(sessao, usuario);

  if (proprio) {
    // Fechamento próprio exige 'fechar_caixa' no escopo da empresa
    // (admin operacional mantém o bypass já existente do service).
    const ok = await UsuarioEmpresaService.usuarioTemPermissaoEmpresa(
      usuario, empresaId, 'fechar_caixa', { db, user: usuario }
    );
    if (!ok) {
      throw erroFechamento(
        'FECHAR_CAIXA_NEGADO',
        'Sem permissão para fechar o próprio caixa nesta empresa.',
        403,
        { empresa_id: empresaId }
      );
    }
  } else {
    // Caixa de terceiro: permissão específica por empresa — SEM bypass admin.
    const okTerceiro = await temPermissaoCaixaEstrita(
      usuario, empresaId, 'fechar_caixa_terceiros', { db }
    );
    if (!okTerceiro) {
      throw erroFechamento(
        'FECHAR_CAIXA_TERCEIRO_NEGADO',
        'Sem permissão específica para fechar caixa de outro funcionário nesta empresa.',
        403,
        { empresa_id: empresaId, sessao_id: sessao.id, operador_id: sessao.operador_id }
      );
    }
  }

  if (excepcional) {
    const okExcepcional = await temPermissaoCaixaEstrita(
      usuario, empresaId, 'fechar_caixa_excepcional', { db }
    );
    if (!okExcepcional) {
      throw erroFechamento(
        'FECHAMENTO_EXCEPCIONAL_NEGADO',
        'Fechamento excepcional exige permissão específica nesta empresa.',
        403,
        { empresa_id: empresaId }
      );
    }
  }

  return { proprio, terceiro: !proprio, excepcional: !!excepcional };
}

/** Consulta de caixa de terceiros exige permissão própria. */
async function autorizarConsultaCaixaTerceiros({ usuario, empresaId, db } = {}) {
  const ok = await temPermissaoCaixaEstrita(
    usuario, empresaId, 'consultar_caixa_terceiros', { db }
  );
  if (!ok) {
    throw erroFechamento(
      'CONSULTA_CAIXA_TERCEIRO_NEGADA',
      'Sem permissão para consultar caixas de outros funcionários nesta empresa.',
      403,
      { empresa_id: empresaId }
    );
  }
  return { autorizado: true };
}

/**
 * Divergência de conferência exige justificativa.
 * Retorna a justificativa normalizada ou lança erro.
 */
function exigirJustificativaDivergencia(diferenca, observacao, { excepcional = false } = {}) {
  const dif = Number(diferenca);
  const temDivergencia = Number.isFinite(dif) && Math.abs(dif) > 0.004;
  const just = String(observacao || '').trim();
  if (temDivergencia && !just) {
    throw erroFechamento(
      'JUSTIFICATIVA_DIVERGENCIA_OBRIGATORIA',
      'Informe a justificativa para a diferença encontrada na conferência.',
      400,
      { diferenca: dif }
    );
  }
  if (excepcional && !just) {
    throw erroFechamento(
      'JUSTIFICATIVA_EXCEPCIONAL_OBRIGATORIA',
      'Fechamento excepcional exige justificativa.',
      400
    );
  }
  return just;
}

/** Já existe fechamento registrado para a sessão? (idempotência) */
async function fechamentoJaRealizado(db, sessaoId) {
  if (!db || sessaoId == null) return false;
  const row = await dbGet(
    db,
    `SELECT id FROM caixa_fechamentos WHERE sessao_id = ? LIMIT 1`,
    [sessaoId]
  );
  return !!row;
}

module.exports = {
  temPermissaoCaixaEstrita,
  sessaoDoProprioOperador,
  autorizarFechamentoCaixa,
  autorizarConsultaCaixaTerceiros,
  exigirJustificativaDivergencia,
  fechamentoJaRealizado,
  erroFechamento
};
