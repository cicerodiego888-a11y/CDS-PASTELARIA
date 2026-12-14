'use strict';

const express = require('express');
const router = express.Router();
const db = require('../database');
const { criarMiddlewareContextoEmpresa } = require('../services/fiscalNaoFiscal/empresaContexto');
const { verificarPermissaoEspecifica } = require('../middleware/auth');
const OrigemVenda = require('../services/vendas/OrigemVendaService');

router.use(criarMiddlewareContextoEmpresa(db));

function empresaIdDoReq(req) {
  const id = Number(req.empresaId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    const err = new Error('Empresa do contexto é obrigatória.');
    err.statusCode = 400;
    err.codigo = 'EMPRESA_OBRIGATORIA';
    throw err;
  }
  return id;
}

function responderErro(res, err) {
  const status = err.statusCode || 500;
  res.status(status).json({
    success: false,
    error: err.message || 'Erro interno.',
    mensagem: err.message || 'Erro interno.',
    codigo: err.codigo || err.code || undefined
  });
}

router.get('/', verificarPermissaoEspecifica('pdv'), async (req, res) => {
  try {
    const somenteAtivas = String(req.query.ativas || req.query.somente_ativas || '')
      .trim()
      .toLowerCase();
    const lista = await OrigemVenda.listarOrigens(db, empresaIdDoReq(req), {
      somenteAtivas: somenteAtivas === '1' || somenteAtivas === 'true'
    });
    res.json({ success: true, origens: lista });
  } catch (err) {
    responderErro(res, err);
  }
});

router.get('/codigo/:codigo', verificarPermissaoEspecifica('pdv'), async (req, res) => {
  try {
    const origem = await OrigemVenda.obterPorCodigo(db, empresaIdDoReq(req), req.params.codigo, {
      exigirAtiva: true
    });
    res.json({ success: true, origem });
  } catch (err) {
    responderErro(res, err);
  }
});

router.post('/', verificarPermissaoEspecifica('pdv'), async (req, res) => {
  try {
    const body = req.body || {};
    const origem = await OrigemVenda.cadastrarOrigem(db, empresaIdDoReq(req), {
      codigo: body.codigo,
      nome: body.nome,
      ativo: body.ativo
    });
    res.status(201).json({ success: true, origem });
  } catch (err) {
    responderErro(res, err);
  }
});

router.put('/:id', verificarPermissaoEspecifica('pdv'), async (req, res) => {
  try {
    const body = req.body || {};
    const origem = await OrigemVenda.atualizarOrigem(db, empresaIdDoReq(req), req.params.id, {
      codigo: body.codigo,
      nome: body.nome,
      ativo: body.ativo
    });
    res.json({ success: true, origem });
  } catch (err) {
    responderErro(res, err);
  }
});

router.post('/:id/inativar', verificarPermissaoEspecifica('pdv'), async (req, res) => {
  try {
    const origem = await OrigemVenda.inativarOrigem(db, empresaIdDoReq(req), req.params.id);
    res.json({ success: true, origem });
  } catch (err) {
    responderErro(res, err);
  }
});

module.exports = router;
